# Dice Learning Agent

## Goal
Analyze dice images and sum only the TOP-facing numbers.
Learns from user corrections over time via a persistent knowledge base.

## Key Rules
- NEVER count side faces — only the face pointing directly upward
- Store all corrections in `dice-knowledge.json`
- System prompt is rebuilt dynamically from stored corrections each call

## Stack
- Node.js ESM (import/export)
- @anthropic-ai/sdk — Claude Vision API
- sharp — image preprocessing (resize before sending)
- dotenv — API key from .env file
- fs-extra — JSON knowledge base persistence

## File Structure
```
src/
  agent.js      — DiceAgent class (API calls + learning methods)
  knowledge.js  — DiceKnowledgeBase class (persistence + prompt building)
  cli.js        — Interactive CLI loop
setup.js        — First-time setup (installs deps + configures API key)
dice-knowledge.json — Auto-generated, persists learned rules
.env            — ANTHROPIC_API_KEY (never commit this)
```

## Models (set in .env)
- `claude-haiku-4-5`  → dev/testing (cheapest)
- `claude-sonnet-4-6` → balanced
- `claude-opus-4-5`   → best accuracy for tricky angles

## Commands
- `node setup.js`   — first-time setup
- `node src/cli.js` — run the agent
- `npm start`       — alias for above

## Do not
- Commit .env or dice-knowledge.json
- Change ESM to CJS (project uses "type": "module")
