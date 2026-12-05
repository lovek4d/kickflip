# The refusal pages name the tailnet in its adapter's words

[The tailnet sits behind one removable adapter](2026-12-05-0221-the-tailnet-sits-behind-one-removable-adapter.md) left the refusal pages naming Tailscale, so a fork that drops it still said "Tailscale didn't answer".

- **The adapter gives the words.** Each exports `refusalWords`: `account`, the owner's account on it, and `subject`, its name opening a sentence. `hub/front-door.mjs` puts them in the 'other' and 'unread' refusals.
- **Tailscale's pages read as before.** "Only its owner's Tailscale account opens it." and "Tailscale didn't answer" are the owner's copy.
- **With no adapter** they read "Only its owner's tailnet account opens it." and "The tailnet didn't answer".
- The readiness row's id stays `tailscale`: it is the Hub page's icon key, not words anyone reads.

Considered:

- Building both sentences from the adapter's `name`. A product name takes no article and a generic one does, and `no tailnet` reads wrong in either sentence.
- Wording every install "the tailnet". It would change the copy on a host that has Tailscale.
