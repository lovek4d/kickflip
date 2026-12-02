# A drag past a column's minimum collapses it, and the header's toggle brings the pane back

The sidebar rail collapsed only from its logo, and the right pane not at all (#1327). The owner picked the prototype's sliver take.

- **Drag.** A handle dragged past its column's minimum (sidebar 220px, pane 360px) shrinks the column to a greyed sliver at the pointer, with "Release to collapse" beside it. Letting go there collapses it: the sidebar as its logo does, the pane with the lanes taking its width. Dragging back out, or a cancelled drag, collapses nothing. The sidebar comes back at the width it had before the drag.
- **Toggle.** A grey two-pane icon is always at the far right of a board's header from 900px, its right half filled while the pane is open and empty while it is collapsed. A tap collapses the pane or brings it back at the centre split. Below 900px it is hidden. The state is kept per device for every board (`hub:paneCollapsed`, `pane-collapsed` on `<html>`).
- **Sheets.** While the pane is collapsed (`BoardUI.paneShows`) the reader family opens as on a phone: modal, full height on the bottom edge, `.sheet`'s 560px wide at most, and none opens by itself. A sheet open as the pane collapses changes over in place; one that opened by itself closes. Opening a card leaves the pane collapsed.
- The sheets that are centred modals on a desktop (settings, Repo review) and the small sheets are unchanged.
