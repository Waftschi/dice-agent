# 🎲 Dice Learning Agent

A dynamic AI agent that reads dice images and learns from your corrections over time.

## What it does
- Analyzes dice photos using Claude Vision
- Counts **only the TOP face** of each die
- Ignores side faces even when clearly visible
- Learns from your corrections — gets smarter with each session

## Quick Start

```bash
# 1. Install & configure (run once)
node setup.js

# 2. Start the agent
npm start
```

## Usage

```
Image path / URL / command: ./my-dice-photo.jpg

🎲  Dice Analysis:
  ────────────────────────────────────────────
  Die #1:  TOP = 4
           (side faces visible but ignored: 2, 6)
  Die #2:  TOP = 3
  Die #3:  TOP = 5  ⚠️  low confidence
  ────────────────────────────────────────────
  SUM = 12

Feedback:
[y] correct  [s] fix sum  [f] false positive  [q] ask question  [n] next
```

## Feedback options
| Key | Action |
|-----|--------|
| `y` | Result was correct — updates accuracy |
| `s` | Fix the sum + explain why (angle/tilt) |
| `f` | Mark a specific face as false positive |
| `q` | Ask a follow-up question about the image |
| `n` | Next image |

## Model selection
Edit `.env` to switch models:
```
CLAUDE_MODEL=claude-haiku-4-5   # cheapest — good for dev
CLAUDE_MODEL=claude-sonnet-4-6  # balanced
CLAUDE_MODEL=claude-opus-4-5    # best accuracy for tricky angles
```

## Files
| File | Purpose |
|------|---------|
| `.env` | Your API key (never commit!) |
| `dice-knowledge.json` | Auto-generated — stores all learned rules |
| `src/agent.js` | Claude API calls + learning methods |
| `src/knowledge.js` | Knowledge base + dynamic prompt builder |
| `src/cli.js` | Interactive CLI |

## Claude Code commands
```
/analyze ./photo.jpg
/correct sum=7 counts=2,3,2 note=die tilted 30deg
/stats
```

## Requirements
- Node.js 18+
- Anthropic API key (get one at console.anthropic.com)
