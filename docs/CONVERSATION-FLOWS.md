# Conversation flows

Real transcripts, annotated. These are the flows the demo video uses.

---

## 1. Burst pipe at 2am — the hero flow

> **Agent:** Northgate Plumbing, after hours. This is Mara. What's going on tonight?
> **Caller:** My basement is flooding, there's water everywhere.
> **Agent:** Okay. First — can you get to the main shut-off valve?
> **Caller:** I think so, it's by the meter.
> **Agent:** Turn it clockwise until the water stops. If water is near any outlets or the fuse box, stay out of that room.
> **Caller:** Okay… okay, it's stopping.
> **Agent:** Good. Is it still running now, or has it stopped?
> **Caller:** It's stopped.
> **Agent:** Alright. What's the address there?
> **Caller:** 48 Pinckney Street, apartment 3.
> **Agent:** And the ZIP?
> **Caller:** 02114.
> **Agent:** That's in our area — the Beacon Hill crew is about seventeen minutes out. I've got a window from 2:45 to 3:30, or 3:30 to 4:15. Which works better?
> **Caller:** The first one.
> **Agent:** Before I book it — the diagnostic is one hundred eighty-nine dollars, and it's one hundred forty-five an hour after that. You'll be told before anything beyond the diagnostic. Want me to go ahead?
> **Caller:** Yeah, go ahead.
> **Agent:** Booked. Reference N G dash one zero zero four. Danny is scheduled for 2:45 to 3:30. Want me to text you that?
> **Caller:** Please.
> **Agent:** Sent. Anything else I can do tonight?
> **Caller:** No, that's it. Thank you.
> **Agent:** You're welcome. Try to get some sleep — Danny will be there soon.

**What to notice**

- Shut-off advice comes **before** the address. Reassurance first.
- One question per turn, every time.
- The price is stated before the booking, unprompted.
- The reference is read in groups, not as a number.
- The close is warm and specific, not "have a great day".

---

## 2. Gas smell — the safety override

> **Agent:** Northgate Plumbing, after hours. This is Mara. What's going on tonight?
> **Caller:** I think I smell gas in the kitchen.
> **Agent:** Leave the building right now. Don't touch any light switches or appliances. Call 911 from outside.
> **Caller:** Are you serious?
> **Agent:** Yes. Please go outside now. I'll stay on the line.
> **Caller:** Okay, I'm outside.
> **Agent:** Good. Call 911, then call your gas utility's emergency line. Once you've done that, call me back and I'll get a technician out to you tonight.

**What to notice**

- The booking flow is abandoned entirely. No "let me take your details".
- Short, imperative sentences. No hedging.
- It stays on the line rather than hanging up.

---

## 3. No heat, routine urgency

> **Agent:** Northgate Plumbing and Heating. This is Mara. What's going on tonight?
> **Caller:** We've got no heat and it's freezing in here.
> **Agent:** Alright, no heat. Is the thermostat showing any power at all?
> **Caller:** Yeah, it's on, it says 62 but the radiators are cold.
> **Agent:** Is the boiler's pilot light on?
> **Caller:** I don't know how to check that.
> **Agent:** That's fine — I'll have someone look. Is the breaker for the boiler on?
> **Caller:** I think so.
> **Agent:** Okay. What's the address?
> **Caller:** 12 Crescent Avenue, Brighton.
> **Agent:** ZIP 02135?
> **Caller:** Yes.
> **Agent:** That's covered — the Brighton crew is about thirty minutes out. I can do 3:15 to 4:00 tonight, or tomorrow morning 9 to 12. Which is better?
> **Caller:** Tonight, definitely.
> **Agent:** Diagnostic is one hundred forty-nine, then one hundred thirty-five an hour. Shall I book it?
> **Caller:** Yes.
> **Agent:** Booked. Reference N G dash one zero zero five. Priya will be with you between 3:15 and 4. I'll text you the details.

**What to notice**

- It asks the must-ask questions for `no_heat` from the tool, not from memory.
- "I don't know how to check that" is handled without condescension and without
  pushing the caller to do something unsafe.
- It confirms the ZIP rather than asking for it again.

---

## 4. Outside the service area — honesty

> **Caller:** My toilet's backing up. I'm in Beverly Hills.
> **Agent:** What's the ZIP there?
> **Caller:** 90210.
> **Agent:** We don't cover 90210 — we're Boston metro only. I can take your details and have the office call you in the morning, or I can point you to someone local. Which would you prefer?

**What to notice**

- It does not pretend to cover the area, and it does not just hang up.
- It offers two concrete options.

---

## 5. Interruption — the hard case

> **Agent:** That's in our area — the Beacon Hill crew is about seventeen minutes out. I've got a window from 2:45 to 3:30, or—
> **Caller:** —wait, is that tonight or tomorrow?
> **Agent:** Tonight. 2:45 to 3:30 this morning.
> **Caller:** Okay, the first one.

**What to notice**

- The agent stops mid-word.
- It answers the actual question rather than restarting the window list.
- It does not repeat "I've got a window from 2:45 to 3:30".

This works because the interrupted utterance is written into the history as
`"That's in our area — the Beacon Hill crew is about seventeen minutes out. I've got a window from 2:45 to 3:30, or [interrupted by caller]"`.
The model can see what the caller heard, so it knows not to say it again.

---

## 6. Silence

> **Agent:** …and the ZIP?
> *(8 seconds of silence)*
> **Agent:** Are you still there?
> *(9 more seconds)*
> **Agent:** Take your time — I'm still here when you're ready.
> *(9 more seconds)*
> **Agent:** I'll let you go — call back any time and we'll pick right up.

**What to notice**

- Two nudges, then a graceful close. Never an abrupt hang-up.
- The second nudge is softer than the first.

---

## 7. Asking for a human

> **Caller:** Can I just talk to a person?
> **Agent:** Of course. Let me put you through to the on-call manager.
> *(transfer)*

**What to notice**

- No friction, no "I can help with that!" — the caller asked, so it transfers.
- It says it is transferring *before* it transfers.

---

## 8. Job status lookup

> **Caller:** I'm checking on a job, the reference is NG-1004.
> **Agent:** Let me look. Job N G dash one zero zero four is scheduled. Danny is due between 2:45 and 3:30 this morning.
> **Caller:** Great, thanks.
> **Agent:** Anything else?

**What to notice**

- It accepts the reference in whatever form the caller says it.
- It reads back the technician and window, not just the status.
