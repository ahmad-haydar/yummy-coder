const { app, BrowserWindow, globalShortcut } = require('electron');
const path = require('path');
const screenshot = require('screenshot-desktop');
const fs = require('fs');
const { OpenAI } = require('openai');
const https = require('https');

// Enable hot reload in development
try {
  require('electron-reloader')(module, {
    debug: false,
    watchRenderer: true
  });
} catch (err) {
  console.log('Error setting up electron-reloader:', err);
  // Continue without hot reload
}

// Paths for config handling
const userDataPath = app.getPath('userData');
const configFolderPath = path.join(userDataPath, 'config');
const configFilePath = path.join(configFolderPath, 'config.json');

// Ensure config directory exists
if (!fs.existsSync(configFolderPath)) {
  fs.mkdirSync(configFolderPath, { recursive: true });
  console.log(`Created config directory: ${configFolderPath}`);
}

let config;
try {
  // First check if config file exists in user data directory
  if (!fs.existsSync(configFilePath)) {
    // If not, check if we have a example config in resources (production) or current directory (dev)
    let exampleConfigPath;
    if (app.isPackaged) {
      // In production, look for config-example.json in resources folder
      exampleConfigPath = path.join(process.resourcesPath, 'config-example.json');
    } else {
      // In development, use local config-example.json
      exampleConfigPath = path.join(__dirname, 'config-example.json');
    }

    if (fs.existsSync(exampleConfigPath)) {
      // Copy example config to user's config location
      fs.copyFileSync(exampleConfigPath, configFilePath);
      console.log(`Created config file at: ${configFilePath} (from template)`);
    } else {
      // Create default config if example doesn't exist
      const defaultConfig = {
        apiKey: "",
        model: "gpt-4o-mini"
      };
      fs.writeFileSync(configFilePath, JSON.stringify(defaultConfig, null, 2));
      console.log(`Created default config file at: ${configFilePath}`);
    }
  }

  // Read config from user data directory
  const configData = fs.readFileSync(configFilePath, 'utf8');
  config = JSON.parse(configData);
  
  if (!config.apiKey || config.apiKey === "your-openai-api-key-here") {
    throw new Error("API key is missing or using default value in config.json. Please edit the file at: " + configFilePath);
  }
  
  // Set default model if not specified
  if (!config.model) {
    config.model = "gpt-4o-mini";
    console.log("Model not specified in config, using default:", config.model);
    // Save the updated config with default model
    fs.writeFileSync(configFilePath, JSON.stringify(config, null, 2));
  }
} catch (err) {
  console.error("Error reading config:", err);
  console.error("Please check your configuration at:", configFilePath);
  // In production, keep the app running so user can see the error
  if (!app.isPackaged) {
    app.quit();
  }
}

// Only initialize OpenAI if we have a valid API key
const openai = config && config.apiKey ? new OpenAI({ apiKey: config.apiKey }) : null;

let mainWindow;
let screenshots = [];
let multiPageMode = false;
let isProcessing = false; // Add flag to track processing state

// Global variable to track current opacity
let currentOpacity = 1.0;
// Add a variable to track window visibility
let windowVisible = true;

function updateInstruction(instruction) {
  if (mainWindow?.webContents) {
    mainWindow.webContents.send('update-instruction', instruction);
  }
}

function hideInstruction() {
  if (mainWindow?.webContents) {
    mainWindow.webContents.send('hide-instruction');
  }
}

async function captureScreenshot() {
  try {
    hideInstruction();
    mainWindow.hide();
    await new Promise(res => setTimeout(res, 200));

    const timestamp = Date.now();
    const imagePath = path.join(app.getPath('pictures'), `screenshot_${timestamp}.png`);
    console.log('Taking screenshot to:', imagePath);
    
    await screenshot({ filename: imagePath });
    console.log('Screenshot captured successfully');

    const imageBuffer = fs.readFileSync(imagePath);
    const base64Image = imageBuffer.toString('base64');
    console.log('Converted to base64, length:', base64Image.length);

    // Clean up the temporary file
    try {
      fs.unlinkSync(imagePath);
      console.log('Cleaned up temporary screenshot file');
    } catch (cleanupErr) {
      console.error('Failed to cleanup screenshot file:', cleanupErr);
    }

    // Only show the window if it was visible before taking screenshot
    if (windowVisible) {
      mainWindow.show();
    }
    return base64Image;
  } catch (err) {
    console.error('Screenshot capture failed:', err);
    // Always show the window on error
    mainWindow.show();
    windowVisible = true; // Reset visibility state on error
    
    if (mainWindow.webContents) {
      mainWindow.webContents.send('error', `Failed to capture screenshot: ${err.message}`);
    }
    throw err;
  }
}

async function processScreenshots() {
  return new Promise(async (resolve, reject) => {
    try {
      isProcessing = true;
      
      if (!openai) {
        isProcessing = false;
        mainWindow.webContents.send('error', `OpenAI API not initialized. Please add your API key to the config file at: ${configFilePath}`);
        mainWindow.webContents.send('loading-end');
        reject(new Error("OpenAI API not initialized"));
        return;
      }
      
      mainWindow.webContents.send('loading-start', multiPageMode ? `Processing ${screenshots.length} screenshots...` : undefined);
      
      const messages = [
        { type: "text", text: "Solve this coding question as if you're a software engineer in a technical interview. Structure your answer like this:\n\nThoughts: Talk through your initial approach and problem-solving process, as you would verbally in an interview. Mention any clarifications you'd ask, assumptions you're making, and your reasoning.\n\nSolution: Provide your code solution using standard markdown code blocks. IMPORTANT: You MUST correctly identify the programming language from the screenshot and specify it in the code block syntax like ```java, ```python, ```cpp, etc. If you're unsure about the language, make your best guess based on syntax. Never use ```plaintext or omit the language specification.\n\n**IMPORTANT: ADD A DETAILED COMMENT FOR EVERY LINE OR BLOCK OF CODE** explaining what it does and why it's necessary. Your comments should help an interviewer understand your thought process and reasoning behind each implementation decision.\n\nComplexity: Analyze the time and space complexity of your solution. Be precise with Big O notation and explain your reasoning.\n\nExplanation: Discuss any alternative approaches you considered, potential optimizations, edge cases, and how you'd test this solution. Mention any tradeoffs in your approach." }
      ];
      screenshots.forEach(img => messages.push({ type: "image_url", image_url: { url: `data:image/png;base64,${img}` } }));

      const response = await openai.chat.completions.create({
        model: config.model,
        messages: [{ role: "user", content: messages }],
        max_tokens: 5000,
        stream: true
      });

      let fullResponse = "";
      for await (const chunk of response) {
        if (!isProcessing) {
          console.log("Processing stopped by reset");
          return;
        }
        
        const content = chunk.choices[0]?.delta?.content || "";
        if (content) {
          fullResponse += content;
          mainWindow.webContents.send('stream-chunk', content);
        }
      }

      mainWindow.webContents.send('loading-end', fullResponse);
      isProcessing = false;
      resolve();
    } catch (err) {
      console.error("Error in processScreenshots:", err);
      isProcessing = false;
      mainWindow.webContents.send('error', err.message);
      mainWindow.webContents.send('loading-end');
      reject(err);
    }
  });
}

// Function to create a smaller thumbnail version of the screenshot
function createThumbnail(base64Image) {
  try {
    // Validate base64 input
    if (!base64Image || typeof base64Image !== 'string') {
      console.error('Invalid base64 image data');
      return null;
    }

    // Ensure we have proper base64 image data
    if (!base64Image.includes('base64,')) {
      base64Image = `data:image/png;base64,${base64Image}`;
    }

    // Return the complete image data instead of truncating
    // The img tag's width/height attributes will handle the resizing
    return base64Image;
  } catch (err) {
    console.error("Error creating thumbnail:", err);
    return null;
  }
}

// Reset everything
function resetProcess() {
  isProcessing = false;
  screenshots = [];
  multiPageMode = false;
  
  if (!windowVisible) {
    mainWindow.show();
    windowVisible = true;
  }
  
  mainWindow.webContents.send('clear-result');
  mainWindow.webContents.send('show-welcome');
  mainWindow.webContents.send('multi-mode-reset');
  
  console.log("Reset: cleared all state");
  updateInstruction("Ready to take screenshot");
}

// Function to save settings
function saveSettings() {
  const settingsPath = path.join(app.getPath('userData'), 'settings.json');
  const settings = {
    opacity: currentOpacity
  };
  
  try {
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
    console.log('Settings saved:', settings);
  } catch (err) {
    console.error('Failed to save settings:', err);
  }
}

// Function to load settings
function loadSettings() {
  const settingsPath = path.join(app.getPath('userData'), 'settings.json');
  
  try {
    if (fs.existsSync(settingsPath)) {
      const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      if (settings.opacity) {
        currentOpacity = settings.opacity;
        console.log('Loaded opacity setting:', currentOpacity);
      }
    }
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
}

// Function to update window transparency and show brief status
function adjustTransparency(change) {
  currentOpacity = Math.max(0.1, Math.min(1.0, currentOpacity + change));
  console.log(`Adjusting opacity: ${currentOpacity.toFixed(1)}`);
  mainWindow.setOpacity(currentOpacity);
  
  // Save the setting
  saveSettings();
  
  // Show brief status message
  mainWindow.webContents.send('update-instruction', `Transparency: ${Math.round(currentOpacity * 100)}%`);
  
  // Restore normal instruction after a delay
  setTimeout(() => {
    updateInstruction("Ready to take screenshot");
  }, 1500);
}

// Function to toggle window visibility
function toggleWindowVisibility() {
  if (windowVisible) {
    // Hide window
    console.log("Hiding window...");
    mainWindow.hide();
    windowVisible = false;
  } else {
    // Show window
    console.log("Showing window...");
    mainWindow.show();
    mainWindow.focus(); // Ensure window gets focus
    windowVisible = true;
    
    // Update instruction to indicate window is now visible
    updateInstruction("Window visible");
    
    // Restore normal instruction after a delay
    setTimeout(() => {
      updateInstruction("Ready to take screenshot");
    }, 1500);
  }
}

// Add a function to finalize multi-page mode and process screenshots
function finalizeMultiPageMode() {
  if (screenshots.length === 0) {
    mainWindow.webContents.send('error', "No screenshots captured. Take at least one screenshot first.");
    return;
  }
  
  // Keep multiPageMode true until processing is complete to maintain UI state
  updateInstruction(`Processing ${screenshots.length} pages...`);
  
  // Process all collected screenshots
  processScreenshots()
    .then(() => {
      // Reset mode flag after processing is complete
      console.log("Finished processing multi-page screenshots");
    })
    .catch(err => {
      console.error("Error processing multi-page screenshots:", err);
      // Notify the renderer about the error
      mainWindow.webContents.send('error', `Error processing screenshots: ${err.message}`);
    });
}

// Function to check for updates
function checkForUpdates() {
  if (!app.isPackaged) {
    // Skip update check in development mode
    return;
  }
  
  const currentVersion = app.getVersion();
  console.log(`Current version: ${currentVersion}`);
  
  // GitHub API URL for releases (replace with your actual repository)
  const options = {
    host: 'api.github.com',
    path: '/repos/yourusername/open-coder/releases/latest',
    headers: {
      'User-Agent': `YummyCoder/${currentVersion}`
    }
  };

  const req = https.get(options, (res) => {
    let data = '';
    
    res.on('data', (chunk) => {
      data += chunk;
    });
    
    res.on('end', () => {
      try {
        if (res.statusCode === 200) {
          const release = JSON.parse(data);
          const latestVersion = release.tag_name.replace('v', '');
          
          // Simple version comparison - this can be enhanced for more complex version strings
          if (latestVersion > currentVersion) {
            mainWindow.webContents.send('update-available', {
              version: latestVersion,
              releaseUrl: release.html_url
            });
          }
        }
      } catch (error) {
        console.error('Error checking for updates:', error);
      }
    });
  });
  
  req.on('error', (error) => {
    console.error('Error checking for updates:', error);
  });
  
  req.end();
}

function createWindow() {
  // Load settings first
  loadSettings();
  
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 600,
    title: "YummyCoder",
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    },
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    paintWhenInitiallyHidden: true,
    contentProtection: true,
    type: 'toolbar',
    ignoreMouseEvents: true,
    clickThrough: true,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    opacity: currentOpacity, // Set initial opacity
  });

  mainWindow.setIgnoreMouseEvents(true, { forward: true });
  mainWindow.setContentProtection(true);
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.setAlwaysOnTop(true, 'screen-saver', 1);

  mainWindow.loadFile('index.html');

  // Window movement shortcuts - using arrow keys
  globalShortcut.register('CommandOrControl+Alt+Left', () => {
    const [x, y] = mainWindow.getPosition();
    mainWindow.setPosition(x - 10, y);
  });

  globalShortcut.register('CommandOrControl+Alt+Right', () => {
    const [x, y] = mainWindow.getPosition();
    mainWindow.setPosition(x + 10, y);
  });

  globalShortcut.register('CommandOrControl+Alt+Up', () => {
    const [x, y] = mainWindow.getPosition();
    mainWindow.setPosition(x, y - 10);
  });

  globalShortcut.register('CommandOrControl+Alt+Down', () => {
    const [x, y] = mainWindow.getPosition();
    mainWindow.setPosition(x, y + 10);
  });

  // Scrolling shortcuts - using arrow keys
  globalShortcut.register('CommandOrControl+Alt+Shift+Up', () => {
    mainWindow.webContents.send('scroll', -100);
  });

  globalShortcut.register('CommandOrControl+Alt+Shift+Down', () => {
    mainWindow.webContents.send('scroll', 100);
  });

  // Ctrl+Shift+S => single or final screenshot
  globalShortcut.register('CommandOrControl+Shift+S', async () => {
    try {
      // Save the current visibility state
      const wasVisible = windowVisible;
      
      // If in multi-page mode, finalize the multi-page collection
      if (multiPageMode) {
        // If already have screenshots, finalize without taking another one
        if (screenshots.length > 0) {
          console.log(`Finalizing multi-page mode with ${screenshots.length} screenshots`);
          updateInstruction(`Finalizing ${screenshots.length} pages...`);
          
          // Update UI with finalizing message
          mainWindow.webContents.send('update-status', {
            status: 'finalizing',
            count: screenshots.length
          });
          
          finalizeMultiPageMode();
        } else {
          // If no screenshots yet, take one and finalize
          console.log("Taking single screenshot in multi-page mode");
          updateInstruction("Taking screenshot...");
          const img = await captureScreenshot();
          screenshots.push(img);
          
          // Update UI with the single screenshot
          const thumbnail = createThumbnail(img);
          mainWindow.webContents.send('screenshot-added', screenshots.length, thumbnail);
          
          // Then finalize
          finalizeMultiPageMode();
        }
      } else {
        // Normal single-screenshot mode
        console.log("Taking single screenshot");
        updateInstruction("Taking screenshot...");
        const img = await captureScreenshot();
        screenshots.push(img);
        await processScreenshots();
      }
      
      // Restore visibility to previous state
      if (wasVisible) {
        mainWindow.show();
        windowVisible = true;
      }
    } catch (error) {
      console.error("Ctrl+Shift+S error:", error);
      // Always show window on error
      mainWindow.show();
      windowVisible = true;
    }
  });

  // Ctrl+Shift+A => multi-page mode
  globalShortcut.register('CommandOrControl+Shift+A', async () => {
    try {
      // Save the current visibility state
      const wasVisible = windowVisible;
      
      // First-time activation of multi-mode
      if (!multiPageMode) {
        multiPageMode = true;
        console.log("Entering multi-page mode");
        updateInstruction("Multi-page mode active");
        // Notify renderer about multi-mode activation
        mainWindow.webContents.send('multi-mode-activated');
      }
      
      console.log("Taking multi-page screenshot");
      updateInstruction("Taking screenshot for page...");
      const img = await captureScreenshot();
      screenshots.push(img);
      
      // Create thumbnail and notify renderer
      const thumbnail = createThumbnail(img);
      mainWindow.webContents.send('screenshot-added', screenshots.length, thumbnail);
      
      // Update instruction to show how many pages have been captured
      console.log(`Added page ${screenshots.length} to multi-page collection`);
      
      if (screenshots.length === 1) {
        updateInstruction(`Added 1 page. Add more with Ctrl+Shift+A or finalize with Ctrl+Shift+S.`);
      } else {
        updateInstruction(`Added ${screenshots.length} pages. Press Ctrl+Shift+S to finalize.`);
      }
      
      // Restore visibility to previous state
      if (wasVisible) {
        mainWindow.show();
        windowVisible = true;
      }
    } catch (error) {
      console.error("Ctrl+Shift+A error:", error);
      // Always show window on error
      mainWindow.show();
      windowVisible = true;
    }
  });

  // Ctrl+Shift+R => reset
  globalShortcut.register('CommandOrControl+Shift+R', () => {
    resetProcess();
  });
     
  // Ctrl+Shift+Q => Quit the application
  globalShortcut.register('CommandOrControl+Shift+Q', () => {
    console.log("Quitting application...");
    app.quit();
  });
  
  // Ctrl+F5 => Force reload the window (useful during development)
  globalShortcut.register('F5', () => {
    console.log("Manually refreshing window...");
    mainWindow.webContents.reloadIgnoringCache();
  });

  // Ctrl+Shift+Plus or Equals key => Increase transparency
  globalShortcut.register('CommandOrControl+Shift+=', () => {
    adjustTransparency(0.1);
  });
  
  // Ctrl+Shift+Minus key => Decrease transparency
  globalShortcut.register('CommandOrControl+Shift+-', () => {
    adjustTransparency(-0.1);
  });

  // Ctrl+Shift+B => Toggle window visibility
  globalShortcut.register('CommandOrControl+Shift+B', () => {
    console.log("Toggling window visibility...");
    toggleWindowVisibility();
  });

  // Update initial instruction to include movement and scroll controls
  updateInstruction("Ready to take screenshot");
  
  // Check for updates after a delay
  setTimeout(checkForUpdates, 5000);
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  globalShortcut.unregisterAll();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

