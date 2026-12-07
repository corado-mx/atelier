# What axe misses, and the manual pass

axe finds the accessibility problems visible in the DOM at one moment. It cannot press keys, wait
for an announcement or judge whether a name makes sense. A clean axe run is not a conformance claim.

## Why

The story tests in `ui-testing` run axe at error level on every story. That catches missing names,
missing `alt`, bad ARIA, duplicate ids and most contrast failures. What is left needs a person or a
`play` function that drives the keyboard.

## What axe cannot see

| Problem                                                                    | Covered by                                                                         |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Focus order that does not follow the reading order                         | Manual pass: Tab through the screen                                                |
| Focus lost to `<body>` after close, delete or a disabled button            | A `play` function asserting `toHaveFocus()` after the action                       |
| A key the pattern defines that does nothing (arrows, Escape, Home)         | A `play` function pressing each key of the APG pattern                             |
| A keyboard trap, or a modal that lets Tab leave                            | Manual pass; a `play` function tabbing past the last control                       |
| A status message that is never announced                                   | Manual pass with a screen reader; a test that the region exists before the message |
| A name that exists but says nothing ("button", "click here", an icon name) | Review                                                                             |
| Contrast over an image, a gradient or a translucent layer                  | axe reports these as `incomplete`: check each by hand                              |
| Text that cannot be resized to 200% or reflowed at 320 CSS pixels          | Manual pass at that zoom                                                           |
| Motion that ignores `prefers-reduced-motion`                               | Manual pass with the setting on; review                                            |

Read axe's `incomplete` list, not only `violations`. Incomplete means axe could not decide.

## The manual pass

Before a component or screen ships, once, and again when its interaction changes:

1. Unplug the mouse. Reach every control with Tab and Shift+Tab, operate it with the keys of its
   pattern, and close every popup with Escape. Focus is always visible and never jumps to the top.
2. Turn on a screen reader (VoiceOver on macOS, NVDA on Windows) and do the main task once. Every
   control is read with a name, a role and its state; every result is announced once.
3. Zoom to 200% and to a 320-pixel-wide window. Nothing overlaps or needs scrolling sideways.
4. Turn on reduced motion. Nothing slides, zooms or parallaxes.

Record what you checked in the pull request, with the browser and screen reader used.
