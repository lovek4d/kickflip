# A rerun mark is written with its words

The board server watches a build's record and resumes the builder of one marked `rerun`. `markRerun` (board/build-resume.mjs) marked the record, settled the card's land, and only then added the words as news. A pass that ran between took the mark and launched the builder without the orchestrator's words or what the failed land hit, and it read them only at its next board command.

The mark and the news now go in one write. The land is settled before that write, from the record as it is about to read (`settleLand`'s `marked`), so no pass launches the builder while the land still reads verified.

Settling after the write was not safe: a pass can take the mark first, and the record then reads as a plain running build, so the land loses who resumed it.

Between the settle and the write the card reads "Builder fixing its land" with no mark yet. A lander is no likelier then than before the resume was asked, since the land pass reads run records, not the land's state, and a failed land's own marker still stands.
