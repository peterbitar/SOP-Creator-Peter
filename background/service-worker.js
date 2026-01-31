// Background service worker for Tango-style documentation recorder
// Handles screenshot capture, storage, and messaging between content script and popup

// Rate limiting for screenshot capture (Chrome allows max 2 calls per second)
let lastScreenshotTime = 0;
const MIN_SCREENSHOT_INTERVAL = 500; // 500ms = 2 per second max
const screenshotQueue = [];
let isProcessingQueue = false;

// Crop and zoom screenshot to focus on clicked element
// Sends screenshot to content script for processing (service workers can't use canvas)
async function cropAndZoomScreenshot(screenshotDataUrl, position, zoomLevel, tabId) {
  try {
    // Send screenshot to content script for cropping/zooming
    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'CROP_AND_ZOOM_SCREENSHOT',
      screenshotDataUrl: screenshotDataUrl,
      position: position,
      zoomLevel: zoomLevel
    });
    
    if (response && response.croppedScreenshot) {
      return response.croppedScreenshot;
    }
    // Fallback to original if processing fails
    return screenshotDataUrl;
  } catch (error) {
    console.error('Error cropping screenshot:', error);
    // Return original if processing fails
    return screenshotDataUrl;
  }
}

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
      // Note: Highlight is already added by content script immediately when click happens
      // We just need to wait a moment for it to be visible before screenshot
      let highlightAdded = true; // Highlight should already be there from content script
      await new Promise(resolve => setTimeout(resolve, 100)); // Wait for highlight to render

      // Capture screenshot of the active tab
      // Use JPEG format with lower quality to reduce file size
      let screenshotDataUrl = null;
      try {
        const fullScreenshot = await chrome.tabs.captureVisibleTab(tab.windowId, {
          format: 'jpeg',
          quality: 60  // Lower quality = smaller file size
        });
        lastScreenshotTime = Date.now();
        
        // Crop and zoom to the clicked element (subtle 1.3x zoom, shows ~1/4 of screen)
        if (step.element && step.element.position) {
          screenshotDataUrl = await cropAndZoomScreenshot(fullScreenshot, step.element.position, 1.3, tab.id);
        } else {
          screenshotDataUrl = fullScreenshot;
        }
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

      // Try to save to storage, handle quota exceeded errors
      try {
        await chrome.storage.local.set({ steps });
      } catch (storageError) {
        // Check if it's a quota exceeded error
        if (storageError.message && storageError.message.includes('quota')) {
          console.warn('Storage quota exceeded, cleaning up...');
          
          // Aggressive cleanup: Keep only last 20 steps, and only last 5 with screenshots
          const MAX_STEPS = 20;
          const MAX_STEPS_WITH_SCREENSHOTS = 5;
          
          // Get recent steps
          const recentSteps = steps.length > MAX_STEPS ? steps.slice(-MAX_STEPS) : steps;
          
          // Remove screenshots from older steps (keep only last 5 with screenshots)
          const cleanedSteps = recentSteps.map((s, index) => {
            // Keep screenshots only for the most recent steps
            if (index >= recentSteps.length - MAX_STEPS_WITH_SCREENSHOTS && s.screenshot) {
              return s; // Keep screenshot
            }
            // Remove screenshot from older steps
            const { screenshot, ...stepWithoutScreenshot } = s;
            return stepWithoutScreenshot;
          });
          
          // Add current step (with screenshot for now)
          cleanedSteps.push(stepWithScreenshot);
          
          // Try saving with cleaned steps
          try {
            await chrome.storage.local.set({ steps: cleanedSteps });
            console.log(`Cleaned up storage: kept ${cleanedSteps.length} steps, ${MAX_STEPS_WITH_SCREENSHOTS} with screenshots`);
          } catch (retryError) {
            // If still failing, remove screenshot from current step too
            console.warn('Still quota exceeded, removing screenshot from current step...');
            const stepWithoutScreenshot = { ...stepWithScreenshot };
            delete stepWithoutScreenshot.screenshot;
            cleanedSteps[cleanedSteps.length - 1] = stepWithoutScreenshot;
            
            try {
              await chrome.storage.local.set({ steps: cleanedSteps });
              console.log('Saved step without screenshot due to quota');
            } catch (finalError) {
              // Last resort: keep only last 10 steps without screenshots
              console.warn('Last resort: keeping only last 10 steps without screenshots');
              const minimalSteps = cleanedSteps.slice(-10).map(s => {
                const { screenshot, ...step } = s;
                return step;
              });
              await chrome.storage.local.set({ steps: minimalSteps });
            }
          }
        } else {
          // Re-throw if it's not a quota error
          throw storageError;
        }
      }

      // Notify popup if it's open (optional, for real-time updates)
      chrome.runtime.sendMessage({
        type: 'NEW_STEP_ADDED',
        step: stepWithScreenshot
      }).catch(() => {
        // Popup might not be open, ignore error
      });
    } catch (error) {
      console.error('Error processing step:', error);
      // If it's a quota error, try to save the step without screenshot
      if (error.message && error.message.includes('quota')) {
        try {
          const stepWithoutScreenshot = { ...step };
          delete stepWithoutScreenshot.screenshot;
          const { steps = [] } = await chrome.storage.local.get(['steps']);
          steps.push(stepWithoutScreenshot);
          // Keep only last 50 steps without screenshots
          const recentSteps = steps.slice(-50);
          await chrome.storage.local.set({ steps: recentSteps });
          console.warn('Saved step without screenshot due to quota exceeded');
        } catch (fallbackError) {
          console.error('Failed to save step even without screenshot:', fallbackError);
        }
      }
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

