# Add reviewer searches nearby GitHub people, then all of GitHub

Add reviewer's GitHub field searches through one route, `/_hub/settings/reviewer-search-github` (hub/reviewer-routes.mjs `searchGitHub`), which the Slack-and-GitHub lookup of a typed name reuses as is.

- **Nearby first.** The members of each board repo's owner and every board repo's collaborators, whose login holds a word of the typed name, listed first. An owner or repo GitHub won't list (a user account has no members) adds no one.
- **Then all of GitHub.** GitHub's user search, matched on login and name, below them, each nearby login left out of it. A failed search still answers with the nearby people and its error.
- **A typed login is confirmed.** Adding or changing a reviewer's GitHub login asks GitHub whether the user exists (`githubUser`) and refuses an unknown one; it is saved in GitHub's own spelling. An unchanged login is not asked about again.
- **Independent of Slack.** The login is never derived from the Slack name; the search runs on what is typed in the GitHub field, else the name field.

Nearby people match on login only: a collaborators list carries no names, and a lookup per person would cost one GitHub call each.
