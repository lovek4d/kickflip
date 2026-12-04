# A name is exported only when another file imports it

In bin/, board/, hub/ and shared/, `export` marks a name that another tracked file imports, statically, through `await import(...)`, through a namespace (`store.x`) or a re-export, tests included. A name only its own file uses is a plain declaration, so `export` tells a reader the name has an outside caller to check before changing it.

The sweep that applied this dropped the keyword only and deleted no code. Names a test imports stay exported. Untracked files are never callers.

Left as they are: `export const { … } =` destructurings (board/domain.mjs's enums and hub/try-fixture.mjs's), since dropping one name from them means splitting the statement, and store.mjs's re-export lists, which name what board.mjs and the tests take from one place.

Considered: deleting the code behind each name too. The code is used inside its file; only the keyword was dead.
