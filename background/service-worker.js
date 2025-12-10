// Background service worker for Tango-style documentation recorder
// Handles screenshot capture, storage, and messaging between content script and popup

// Rate limiting for screenshot capture (Chrome allows max 2 calls per second)
let lastScreenshotTime = 0;
const MIN_SCREENSHOT_INTERVAL = 500; // 500ms = 2 per second max
const screenshotQueue = [];
let isProcessingQueue = false;

// Listen for messages from content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'STEP_RECORDED') {
    handleStepRecorded(message.step, sender.tab);
    sendResponse({ success: true });
  }
  return true; // Keep channel open for async response
});

// Handle a recorded step: capture screenshot and save to storage
async function handleStepRecorded(step, tab) {
  try {
    // Check if recording is enabled
    const { recordingEnabled } = await chrome.storage.local.get(['recordingEnabled']);
    if (!recordingEnabled) {
      return;
    }

    // Add to queue for rate-limited screenshot capture
    screenshotQueue.push({ step, tab });
    processScreenshotQueue();
  } catch (error) {
    console.error('Error handling step:', error);
  }
}

// Process screenshot queue with rate limiting
async function processScreenshotQueue() {
  if (isProcessingQueue || screenshotQueue.length === 0) {
    return;
  }

  isProcessingQueue = true;

  while (screenshotQueue.length > 0) {
    const { step, tab } = screenshotQueue.shift();
    
    // Calculate time since last screenshot
    const timeSinceLastScreenshot = Date.now() - lastScreenshotTime;
    const waitTime = Math.max(0, MIN_SCREENSHOT_INTERVAL - timeSinceLastScreenshot);
    
    // Wait if needed to respect rate limit
    if (waitTime > 0) {
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }

    try {
      // First, ask content script to add visual highlight overlay
      let highlightAdded = false;
      try {
        await chrome.tabs.sendMessage(tab.id, {
          type: 'ADD_HIGHLIGHT',
          position: step.element.position
        });
        highlightAdded = true;
        
        // Wait a moment for the highlight to render
        await new Promise(resolve => setTimeout(resolve, 50));
      } catch (error) {
        // Content script might not be available, continue without highlight
        console.log('Could not add highlight overlay:', error);
      }

      // Capture screenshot of the active tab
      let screenshotDataUrl = null;
      try {
        screenshotDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
          format: 'png',
          quality: 80
        });
        lastScreenshotTime = Date.now();
      } catch (error) {
        console.error('Failed to capture screenshot:', error);
        // Continue without screenshot
      } finally {
        // Remove highlight overlay if we added it
        if (highlightAdded) {
          try {
            await chrome.tabs.sendMessage(tab.id, {
              type: 'REMOVE_HIGHLIGHT'
            });
          } catch (error) {
            // Ignore errors when removing highlight
          }
        }
      }

      // Combine step data with screenshot
      const stepWithScreenshot = {
        ...step,
        screenshot: screenshotDataUrl
      };

      // Get existing steps and add new one
      const { steps = [] } = await chrome.storage.local.get(['steps']);
      steps.push(stepWithScreenshot);

      // Save to storage
      await chrome.storage.local.set({ steps });

      // Notify popup if it's open (optional, for real-time updates)
      chrome.runtime.sendMessage({
        type: 'NEW_STEP_ADDED',
        step: stepWithScreenshot
      }).catch(() => {
        // Popup might not be open, ignore error
      });
    } catch (error) {
      console.error('Error processing step:', error);
    }
  }

  isProcessingQueue = false;
}


// Listen for recording toggle requests from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'TOGGLE_RECORDING') {
    chrome.storage.local.set({ recordingEnabled: message.enabled }, () => {
      sendResponse({ success: true });
    });
    return true;
  }

  if (message.type === 'GET_RECORDING_STATE') {
    chrome.storage.local.get(['recordingEnabled'], (result) => {
      sendResponse({ enabled: result.recordingEnabled || false });
    });
    return true;
  }

  if (message.type === 'CLEAR_STEPS') {
    chrome.storage.local.set({ steps: [] }, () => {
      sendResponse({ success: true });
    });
    return true;
  }
});

