---
description: 'Should load bend-verification: a formal law for the release gate, checked in CI.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

A bug in our release gate could push an untested image to stable. I want a formal law, proven in Bend, that an image only reaches stable after passing every earlier gate, with the proof checked in CI. How do we set that up?
