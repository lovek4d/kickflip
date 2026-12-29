# Contributing

By contributing to kickflip, you license your contribution to Love Kharod under terms that let him use it, change it and relicense it, including under commercial licenses. You also confirm that you have the right to do so.

## Run from a clone

Instead of `npm i -g @lovek4d/kickflip`:

```sh
npm install
npm link
kickflip init
```

`npm link` points the global `kickflip` at your clone, replacing an npm install if there is one. Run `kickflip restart` to see hub changes, and update with `git pull`, not `kickflip update`.
