# Deployment Guide

This guide explains how to deploy and distribute the Documentation Recorder Chrome Extension.

## Option 1: GitHub Releases (Recommended for Private Use)

This is the easiest way to distribute your extension without going through Chrome Web Store review.

### Steps:

1. **Package the Extension**
   ```bash
   # Create a zip file with all extension files (excluding .git, node_modules, etc.)
   zip -r documentation-recorder.zip . -x "*.git*" "*.DS_Store" "node_modules/*" "*.log"
   ```

2. **Create a GitHub Release**
   - Go to your GitHub repository
   - Click "Releases" → "Create a new release"
   - Tag version (e.g., `v1.0.0`)
   - Upload the `documentation-recorder.zip` file
   - Add release notes
   - Publish the release

3. **Installation Instructions for Users**
   - Download the `.zip` file from GitHub Releases
   - Extract the zip file
   - Open Chrome and go to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top right)
   - Click "Load unpacked"
   - Select the extracted folder

## Option 2: Chrome Web Store (For Public Distribution)

For official distribution through Chrome Web Store (requires Google Developer account and review process).

### Prerequisites:
- Google Developer Account ($5 one-time fee)
- Chrome Web Store Developer Dashboard access

### Steps:

1. **Prepare the Extension**
   ```bash
   # Create a production-ready zip (same as above)
   zip -r documentation-recorder.zip . -x "*.git*" "*.DS_Store" "node_modules/*" "*.log"
   ```

2. **Create Chrome Web Store Listing**
   - Go to [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   - Click "New Item"
   - Upload the zip file
   - Fill in store listing details:
     - Name: "Documentation Recorder"
     - Description: Detailed description of features
     - Screenshots: Add screenshots of the extension in action
     - Category: Productivity
     - Privacy policy URL (required)
   - Submit for review

3. **Review Process**
   - Usually takes 1-3 business days
   - Google will review for policy compliance
   - Once approved, extension is publicly available

## Option 3: Self-Hosted Distribution

Host the extension files on your own server and provide installation instructions.

### Steps:

1. **Package the Extension**
   ```bash
   zip -r documentation-recorder.zip . -x "*.git*" "*.DS_Store" "node_modules/*" "*.log"
   ```

2. **Host the Files**
   - Upload the zip file to your web server
   - Create a download page with installation instructions

3. **Provide Installation Instructions**
   - Users download the zip
   - Extract and load as unpacked extension (same as GitHub method)

## Option 4: Direct File Sharing

For quick distribution to a few users:

1. **Package the Extension**
   ```bash
   zip -r documentation-recorder.zip . -x "*.git*" "*.DS_Store" "node_modules/*" "*.log"
   ```

2. **Share the File**
   - Email, Google Drive, Dropbox, etc.
   - Provide installation instructions

## Quick Package Script

Create a `package.sh` script for easy packaging:

```bash
#!/bin/bash
# Package the extension for distribution

VERSION=$(grep '"version"' manifest.json | cut -d'"' -f4)
FILENAME="documentation-recorder-v${VERSION}.zip"

echo "Packaging extension version ${VERSION}..."
zip -r "${FILENAME}" . \
  -x "*.git*" \
  -x "*.DS_Store" \
  -x "node_modules/*" \
  -x "*.log" \
  -x "*.md" \
  -x "package.sh" \
  -x ".gitignore"

echo "Created: ${FILENAME}"
echo "Size: $(du -h ${FILENAME} | cut -f1)"
```

Make it executable:
```bash
chmod +x package.sh
./package.sh
```

## Installation Instructions Template

Copy this for your users:

### How to Install Documentation Recorder Extension

1. **Download the Extension**
   - Download `documentation-recorder.zip` from [your source]
   - Extract the zip file to a folder

2. **Install in Chrome**
   - Open Chrome
   - Go to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top-right corner)
   - Click "Load unpacked"
   - Select the extracted folder
   - The extension should now appear in your extensions list

3. **Start Using**
   - Click the extension icon in Chrome toolbar
   - Click "Start Recording" to begin capturing interactions
   - Your actions will be recorded with screenshots
   - Export as PDF when done

**Note:** If you see "Extension context invalidated" errors, simply reload the extension from `chrome://extensions/`

## Security Considerations

- **Private Use**: GitHub Releases or direct file sharing is fine
- **Public Distribution**: Chrome Web Store is recommended (users trust it more)
- **Enterprise**: Consider Chrome Web Store or internal distribution system
- **Privacy**: Extension only stores data locally (`chrome.storage.local`), never sends data to external servers

## Updating the Extension

When you update the extension:

1. Update version in `manifest.json`
2. Package the new version
3. Distribute using your chosen method
4. Users will need to:
   - Remove old extension
   - Load new version (or update if from Chrome Web Store)

## Troubleshooting

**"Extension context invalidated" errors:**
- This is normal when reloading the extension
- Simply reload the extension from `chrome://extensions/`

**Extension not loading:**
- Make sure all files are included in the zip
- Check that `manifest.json` is in the root folder
- Verify Developer mode is enabled

**Screenshots not capturing:**
- Check that you have permission to capture screenshots
- Verify the tab is active when recording
