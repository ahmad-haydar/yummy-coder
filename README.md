# YummyCoder

YummyCoder is a desktop application that helps you solve coding interview problems. Just take a screenshot of a coding problem, and YummyCoder will provide a detailed solution with explanations.

## Features

- Take screenshots of coding problems
- Multi-page mode for longer problems
- Detailed solutions with:
  - Problem-solving approach
  - Complete code with extensive comments
  - Time and space complexity analysis
  - Alternative approaches and optimizations
- Keyboard shortcuts for all operations
- Adjustable opacity
- Window visibility toggle

## Configuration

On first launch, YummyCoder will create a configuration file in your user data directory:

- Windows: `%APPDATA%\YummyCoder\config\config.json`
- macOS: `~/Library/Application Support/YummyCoder/config/config.json`
- Linux: `~/.config/YummyCoder/config/config.json`

You need to add your OpenAI API key to this file before using the application:

```json
{
  "apiKey": "your-openai-api-key-here",
  "model": "gpt-4o-mini"
}
```

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| Ctrl+Shift+S | Take screenshot / Finalize multi-page |
| Ctrl+Shift+A | Add page in multi-page mode |
| Ctrl+Shift+R | Reset/restart |
| Ctrl+Shift+Q | Quit application |
| Ctrl+Alt+↑↓←→ | Move window |
| Ctrl+Alt+Shift+↑↓ | Scroll content |
| Ctrl+Shift+= | Increase opacity |
| Ctrl+Shift+- | Decrease opacity |
| Ctrl+Shift+B | Toggle window visibility |

## Usage

1. Position the window over your coding problem
2. Press Ctrl+Shift+S to take a screenshot
3. For multi-page problems:
   - Press Ctrl+Shift+A for each page
   - Press Ctrl+Shift+S to finalize and process

## Building from Source

### Prerequisites
- Node.js (v14 or higher)
- npm (v6 or higher)

### Steps
1. Clone the repository:
   ```
   git clone https://github.com/yourusername/open-coder.git
   cd open-coder
   ```

2. Install dependencies:
   ```
   npm install
   ```

3. Run in development mode:
   ```
   npm start
   ```

4. Build for your platform:
   ```
   # For all platforms
   npm run dist
   
   # For specific platforms
   npm run dist-win
   npm run dist-mac
   npm run dist-linux
   ```

## License

MIT
