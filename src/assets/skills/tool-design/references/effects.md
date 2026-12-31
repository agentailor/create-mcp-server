# Tools With Effects: Safe to Repeat

A read tool called twice wastes tokens. A tool that sends, pays, deletes or notifies, called twice, does it twice. This file covers how to make the second call harmless, and what to tell the agent when you can't know whether the first one worked.

## Contents

- [Which tools need this](#which-tools-need-this)
- [Two kinds of repeat](#two-kinds-of-repeat)
- [Guard the replay](#guard-the-replay)
- [Steer the second call](#steer-the-second-call)
- [Worked shape: `send_message`](#worked-shape-send_message)
- [What stays outside the tool](#what-stays-outside-the-tool)

## Which tools need this

- **Read-only tools: no.** Let them be retried freely.
- **Writes that set a state: usually no.** `set_status(order, "shipped")` gives the same result the second time. Where you can choose, prefer this shape: `set_quantity(3)` over `add_quantity(1)`. Check what else the write triggers, though. If it also emails the customer, it has an effect.
- **Everything else that acts: yes.** Sending, paying, creating, notifying, incrementing.

## Two kinds of repeat

They look the same from outside, and each needs its own answer.

| | **Replay** | **Second call** |
| --- | --- | --- |
| Who repeats | The runtime: a retry, or a run resumed after a crash or a pause | The agent: it saw a timeout or an unclear reply and tried again |
| Tool call id | The same | New |
| What stops it | A guard inside the tool | What the tool's reply says |

A guard keyed on the tool call id catches every replay and **no** second call. If you build only the guard, an agent that sees "request timed out" still sends the message twice.

## Guard the replay

**Give each call a key from where it sits, not from what it says**: run id + tool call id. Two calls with identical arguments can be two real actions (two coffees, two reminders), while the same call replayed is one.

- **The key comes from the runtime, never from the model.** Don't make it a parameter the agent fills in: it will invent a new one, or reuse an old one.
- **The id must survive the replay.** If the runtime asks the model again instead of reusing its saved answer, the call gets a new id and the guard misses it.
- **Some surfaces don't pass one.** An MCP server, for example, doesn't see the client's tool call id unless the client sends it. If you control the client, pass it along as metadata. If you don't, treat every call as a second call and rely on the reply.

**Check the key before the effect, where the effect happens:**

| The effect is | Do |
| --- | --- |
| A call to an API that accepts an idempotency key | Claim the key in your database, then call the API with that same key. A retry sends the same key and the same content. Check how long the API remembers keys |
| A write to your own database | Save the key in the same transaction as the write, under a unique constraint. Both happen or neither does |
| A call to an API with no key (many email and text providers) | Claim the key first, then act, then record `sent`, `failed` or `unknown`. Never resend an `unknown` automatically: a person checks with the provider and settles it |

**Return the first result on a repeat**, so the agent sees the same outcome both times. Don't return an "already done" error: the agent may read it as a failure and look for another way.

**An audit log is not a guard.** A row written after the effect can tell you a duplicate happened, but it can't prevent one. To turn the log into a guard, give it a unique key, write the row *before* the effect, and check it first.

## Steer the second call

The agent decides whether to call again from the reply to the first call, so the reply has to settle it.

**Separate "failed" from "unknown".** They lead to opposite moves:

- **Failed**: the provider refused, so nothing happened. Say so, and say what to fix. Calling again is right.
- **Unknown**: a timeout, or a connection lost after the request left. It may have happened. Say that, say not to call again, and name the way to find out.

Reporting a timeout as an error is the common mistake. To an agent, an error means "try again".

**Point out a likely duplicate; don't silently block it.** When a new call closely matches a recent one (same recipient and same content, within a few minutes), do nothing yet: return the earlier action and ask the agent to repeat the call with `confirm_repeat: true` if a second one is really wanted. Blocking outright breaks the legitimate repeat. Letting it through without a word is how the customer gets two texts.

`confirm_repeat` is set by the model, so it prevents a mistake. It is not a permission. If a second send needs a person's approval, enforce that outside the tool.

## Worked shape: `send_message`

Neutral shape, for a provider that takes no idempotency key.

```
name: send_message
description: |
  Sends a text message to a customer. The message is delivered to a real
  person and can't be recalled.

  When to use:
  - "Text Dana that we're running late"

  Returns a status: "sent", "failed" (nothing was sent, safe to fix and call
  again), "unknown" (it may have been sent: do NOT call again, check with
  get_message_status) or "possible_duplicate" (nothing new was sent).

parameters:
  to              (required)  phone number, E.164. Example: "+15550100"
  body            (required)  message text, at most 320 characters
  confirm_repeat  (optional)  default false. Set true only after a
                              "possible_duplicate" reply, when a second
                              message is really wanted.
```

The key isn't in `parameters`: the runtime supplies it.

```
send_message(args, call_key):
  if not store.claim(call_key, args):          # insert under a unique constraint
    prior = store.get(call_key)
    return prior.result or unknown(prior)      # replay: same answer, no second send

  similar = store.recent_similar(args, excluding = call_key)
  if similar and not args.confirm_repeat:
    return store.settle(call_key, possible_duplicate(similar))

  try:
    receipt = provider.send(args)
    result = sent(receipt)
  on Rejected as e:                            # the provider said no
    result = failed(e)
  on any other error:                          # timeout, dropped connection
    result = unknown(call_key)

  return store.settle(call_key, result)        # record the result and return it
```

A claim with no result means the first attempt is still running or died midway. Either way the outcome is unknown, and the reply says so.

`recent_similar` skips messages that `failed` and calls that ended as `possible_duplicate`, since neither sent anything.

The replies:

```
sent:
  { status: "sent", message_id: "msg-81", to: "+15550100", sent_at: "2025-01-14T09:02:00Z" }

failed:
  { status: "failed",
    error: "The provider rejected the number: not a mobile line.",
    next: "Nothing was sent. Ask the user for a mobile number, then call again." }

unknown:
  { status: "unknown",
    reference: "run-12:call-3",
    message: "The provider didn't answer in time. The message may have been sent.",
    next: "Do not call send_message again. Check get_message_status with this reference. If it is still unknown, tell the user." }

possible_duplicate:
  { status: "possible_duplicate",
    earlier: { message_id: "msg-81", to: "+15550100", body: "Running 20 min late", sent_at: "2025-01-14T09:02:00Z" },
    next: "Nothing new was sent. If the user wants a second message, call again with confirm_repeat: true." }
```

Only name a tool like `get_message_status` if it exists. If the provider offers no lookup, `next` should tell the agent to stop and let the user check.

The tests for this shape are in [testing.md](testing.md#tools-with-effects-two-tests).

## What stays outside the tool

**Approval.** Whether a person must approve an action, and whether that approval still matches the arguments, is enforced by the system that runs the tool, not by the tool or its description. The guard still matters there: a run resumed after an approval is one of the ways a call gets replayed.
