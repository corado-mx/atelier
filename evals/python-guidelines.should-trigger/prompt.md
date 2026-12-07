---
description: 'Should load python-guidelines: reviewing a new service pyproject.toml against our Python setup rules.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

I'm about to commit this `pyproject.toml` for a new corado-mx Python service. Does it meet our Python setup rules? Tell me what to change.

```toml
[project]
name = "billing-api"
version = "0.1.0"
requires-python = ">=3.11"
dependencies = ["fastapi", "pydantic"]

[tool.uv]
dev-dependencies = ["pytest", "black", "flake8"]

[tool.pytest.ini_options]
testpaths = ["tests"]
```
