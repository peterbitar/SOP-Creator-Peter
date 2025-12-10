# Tango-Style Documentation Recorder

A Chrome Extension (Manifest V3) that automatically records user interactions for documentation.

## Setup

1. **Load Extension in Chrome**:
   - Open Chrome and navigate to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top right)
   - Click "Load unpacked"
   - Select this project directory

3. **Usage**:
   - Click the extension icon to open the popup
   - Click "Start Recording" to begin capturing interactions
   - Interact with web pages (clicks, form changes, Enter key, copy/paste)
   - View recorded steps in the popup
   - Add notes to each step
   - Export as PDF when done

## Project Structure

```
Test-Capture/
├── manifest.json              # Extension manifest
├── background/
│   └── service-worker.js      # Background script (screenshots, storage)
├── content/
│   └── content-script.js      # Content script (detects interactions)
└── popup/
    ├── popup.html            # Popup UI structure
    ├── popup.css             # Popup styles
    └── popup.js              # Popup logic (toggle, display, export)
```

## Features

- ✅ Recording toggle (on/off)
- ✅ Click detection (with screenshot)
- ✅ Form field change detection (with screenshot)
- ✅ Enter key press detection (with screenshot)
- ✅ Copy/paste detection (with screenshot)
- ✅ Screenshot capture for every action
- ✅ Step storage in chrome.storage.local
- ✅ Step list display with notes
- ✅ PDF export with embedded screenshots

