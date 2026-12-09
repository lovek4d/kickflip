# A model switch soft-restarts the idle hub session

Amends [models and land tests are hub settings only](2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md): the typed `/model` is gone.

Changing Hub settings' Orchestrators while the hub board's session is idle stops the session and resumes it on the new model (`sessions.mjs` changeOrchestratorModel, through startOrchestrator with deaf). The conversation carries on, and nothing is typed into the owner's pane, so a half-typed draft or an open dialog is never written over. A switch of model loses the prompt cache either way, so the restart costs what `/model` did. Busy or not running, the choice applies at the session's next start, as before; a restart that fails also leaves it to the next start.
