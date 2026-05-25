Analyze the dice image at $ARGUMENTS.
- Load and preprocess the image
- Call Claude Vision API with the current knowledge base system prompt
- Return only the TOP face of each die
- List all visible side faces separately (do not count them)
- Output JSON with sum and warnings
