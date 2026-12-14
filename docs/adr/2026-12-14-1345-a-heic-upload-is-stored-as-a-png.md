# A HEIC upload is stored as a PNG

A screenshot attached as HEIC showed in Safari and was blank in Chrome and Firefox, which don't draw HEIC, and agents couldn't read it without converting it by hand. The board stored an upload as sent and served it unchanged.

An upload that is HEIC or HEIF, by its type or its name (a browser that doesn't know HEIC sends no type), is converted to PNG with macOS's `sips` as it arrives. The upload route answers with the PNG's name, url, path, type and size, so the ask or reply points at it. The original stays beside it under `data/uploads`, and a copy to another board takes the PNG alone. A file `sips` can't convert, which includes any on a host without it, is stored as sent: the owner's file is not refused.

`sips` carries a photo's orientation over to the PNG as an EXIF tag, so a turned photo's pixels are rotated and the PNG's EXIF and XMP dropped, which no browser then turns a second time. Only the rotations a camera writes are turned, not the mirrored orientations.

A PNG is often larger than its HEIC and can pass the upload limit, which holds for what the owner sends, not for what the board stores. Uploads stored before this stay as they are.

The upload store, serve and copy moved from `cards.mjs` and `asks.mjs` to `board/uploads.mjs`.
