# Installation Instructions

## Quick Install Guide

### Step 1: Download the Extension

Download `documentation-recorder-v1.0.0.zip` (or the latest version) from:
- GitHub Releases
- Direct download link
- Or any other distribution method

### Step 2: Extract the Files

1. Right-click the `.zip` file
2. Select "Extract All" (Windows) or double-click to extract (Mac)
3. Note the location of the extracted folder

### Step 3: Install in Chrome

1. Open Google Chrome
2. Navigate to `chrome://extensions/`
   - You can type this in the address bar or:
   - Click the three dots menu → More tools → Extensions
3. **Enable Developer Mode**
   - Toggle the "Developer mode" switch in the top-right corner
4. **Load the Extension**
   - Click "Load unpacked" button
   - Select the extracted folder (the one containing `manifest.json`)
   - Click "Select Folder"
5. **Verify Installation**
   - You should see "Tango-Style Documentation Recorder" in your extensions list
   - The extension icon should appear in your Chrome toolbar

### Step 4: Start Using

1. Click the extension icon in your Chrome toolbar
2. Click "Start Recording"
3. Interact with any webpage
4. Your actions will be automatically recorded with screenshots
5. View steps in the popup
6. Export as PDF when done

## Troubleshooting

### Extension Not Appearing
- Make sure Developer mode is enabled
- Verify you selected the correct folder (should contain `manifest.json`)
- Check for any error messages in `chrome://extensions/`

### "Extension context invalidated" Errors
- This is normal when the extension is reloaded
- Simply reload the extension from `chrome://extensions/`
- Click the refresh icon on the extension card

### Screenshots Not Capturing
- Make sure the tab is active when recording
- Check that you have permission to capture screenshots
- Try reloading the extension

### Can't Load Extension
- Make sure all files are extracted from the zip
- Verify the folder structure is correct
- Check that `manifest.json` is in the root folder

## Updating the Extension

When a new version is available:

1. Download the new version
2. Go to `chrome://extensions/`
3. Remove the old extension (click "Remove")
4. Follow the installation steps above with the new version

## Security Note

This extension:
- ✅ Only stores data locally on your computer
- ✅ Never sends data to external servers
- ✅ Only captures screenshots of tabs you're actively using
- ✅ Requires explicit permission to access web pages

Your documentation remains private and secure on your device.
