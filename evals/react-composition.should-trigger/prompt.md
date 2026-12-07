---
description: 'Should load react-composition: a dialog component that grows a flag for every screen.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our React `<ConfirmDialog>` started with `title` and `onConfirm`. Now it takes `isDanger`, `hideCancel`, `showCheckbox`, `isWide`, `confirmLabel`, `secondaryAction` and `renderFooter`, and every new screen asks for one more prop. Half the combinations were never tested. How should we restructure it so screens stop adding props, without breaking the 30 places that use it today?
