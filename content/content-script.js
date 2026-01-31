// Content script for detecting user interactions
// Injected into every webpage to capture clicks and form field changes

// IMMEDIATE LOG to confirm script is loaded - this should appear in console immediately
console.log('🔴 [RECORDER] ===== CONTENT SCRIPT LOADED =====');
console.log('🔴 [RECORDER] Time:', new Date().toISOString());
console.log('🔴 [RECORDER] URL:', window.location.href);
console.log('🔴 [RECORDER] Frame:', window !== window.top ? 'IFRAME (' + window.location.href + ')' : 'MAIN FRAME');
console.log('🔴 [RECORDER] ReadyState:', document.readyState);

let recordingEnabled = false;
let extensionContextValid = true;

// Deduplication: Track recent actions to prevent duplicates
const recentActions = new Map(); // key: actionSignature, value: timestamp
const pendingSends = new Set(); // Track steps currently being sent to prevent duplicates
const processingEvents = new WeakSet(); // Track events currently being processed (synchronous lock)
const DEDUP_WINDOW_MS = 1500; // Ignore duplicate actions within 1.5 seconds (prevents rapid double-clicks but allows legitimate separate clicks)

// Create a unique signature for an action to detect duplicates
function getActionSignature(actionType, element, event) {
  try {
    const selector = element.id ? `#${element.id}` : 
                     element.className ? `.${element.className.split(' ')[0]}` : 
                     element.tagName;
    const position = element.getBoundingClientRect();
    // Use more precise position rounding (5px instead of 10px) to catch same element
    // Include click coordinates from event for extra precision
    const clickX = event && event.clientX !== undefined ? Math.round(event.clientX / 5) * 5 : Math.round(position.left / 5) * 5;
    const clickY = event && event.clientY !== undefined ? Math.round(event.clientY / 5) * 5 : Math.round(position.top / 5) * 5;
    return `${actionType}:${selector}:${clickX}:${clickY}:${Math.round(position.width)}:${Math.round(position.height)}`;
  } catch (e) {
    return `${actionType}:${element.tagName}:${element.id || 'no-id'}:${Date.now()}`;
  }
}

// Create a unique signature for a step (includes timestamp for uniqueness)
function getStepSignature(step) {
  if (!step) return null;
  try {
    const element = step.element;
    const selector = element.id ? `#${element.id}` : 
                     element.className ? `.${element.className.split(' ')[0]}` : 
                     element.tagName;
    // Include position, timestamp (rounded to 50ms), frame info, and click time for better uniqueness
    const pos = element.position || {};
    const timeBucket = step._clickTime ? Math.floor(step._clickTime / 50) : Math.floor(new Date(step.timestamp).getTime() / 50); // Round to 50ms
    const frameInfo = step._frameInfo || (window !== window.top ? 'iframe' : 'main');
    return `${step.actionType}:${selector}:${pos.left || 0}:${pos.top || 0}:${timeBucket}:${frameInfo}:${step.url}`;
  } catch (e) {
    return `${step.actionType}:${Date.now()}:${Math.random()}`;
  }
}

// Check if a click is valid (not a false positive)
function isValidClick(element, event) {
  try {
    // Get element position and dimensions
    const rect = element.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    const left = rect.left;
    const top = rect.top;
    
    // Filter out clicks on elements at (0, 0) - likely programmatic or hidden
    if (left === 0 && top === 0 && width <= 1 && height <= 1) {
      console.log('🔴 [RECORDER] Invalid click: element at (0,0) with zero size');
      return false;
    }
    
    // Filter out clicks on elements with zero or negative dimensions
    if (width <= 0 || height <= 0) {
      console.log('🔴 [RECORDER] Invalid click: element has zero or negative dimensions');
      return false;
    }
    
    // Filter out clicks on elements that are not visible
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      console.log('🔴 [RECORDER] Invalid click: element is not visible');
      return false;
    }
    
    // Filter out clicks that are likely programmatic (no user interaction)
    // Check if the event has the isTrusted property (user-initiated events have isTrusted = true)
    if (event && 'isTrusted' in event && !event.isTrusted) {
      console.log('🔴 [RECORDER] Invalid click: event is not trusted (likely programmatic)');
      return false;
    }
    
    // Filter out clicks on elements that are outside the viewport
    if (left < -100 || top < -100 || left > window.innerWidth + 100 || top > window.innerHeight + 100) {
      console.log('🔴 [RECORDER] Invalid click: element is outside viewport');
      return false;
    }
    
    return true;
  } catch (e) {
    // If we can't validate, allow it (better to record than miss)
    console.log('🔴 [RECORDER] Could not validate click, allowing:', e);
    return true;
  }
}

// Check if this action is a duplicate
function isDuplicateAction(actionType, element, event) {
  const signature = getActionSignature(actionType, element, event);
  const now = Date.now();
  const lastTime = recentActions.get(signature);
  
  if (lastTime && (now - lastTime) < DEDUP_WINDOW_MS) {
    console.log('🔴 [RECORDER] Duplicate action ignored:', signature, 'last:', lastTime, 'now:', now, 'diff:', now - lastTime);
    return true;
  }
  
  // Update the timestamp
  recentActions.set(signature, now);
  
  // Clean up old entries (older than 10 seconds to be safe)
  for (const [key, timestamp] of recentActions.entries()) {
    if (now - timestamp > 10000) {
      recentActions.delete(key);
    }
  }
  
  return false;
}

// Debug logging (can be disabled in production)
const DEBUG = true;
function debugLog(...args) {
  if (DEBUG) {
    console.log('🔴 [RECORDER]', ...args);
  }
}

// Global error handler to catch any uncaught extension context errors
// This MUST be set up before any other code runs
(function() {
  const originalAddEventListener = window.addEventListener;
  window.addEventListener = function(type, listener, options) {
    if (type === 'error') {
      const wrappedListener = function(event) {
        try {
          if (event && event.message && typeof event.message === 'string' && 
              event.message.includes('Extension context invalidated')) {
            extensionContextValid = false;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            return false;
          }
        } catch (e) {
          // Ignore errors in error handler
        }
        if (listener) {
          try {
            return listener.call(this, event);
          } catch (e) {
            // Suppress errors
          }
        }
      };
      return originalAddEventListener.call(this, type, wrappedListener, options);
    }
    return originalAddEventListener.call(this, type, listener, options);
  };
})();

// Set up error handler
window.addEventListener('error', (event) => {
  if (event && event.message && typeof event.message === 'string' && 
      event.message.includes('Extension context invalidated')) {
    extensionContextValid = false;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    return false;
  }
}, true);

// Also catch unhandled promise rejections
window.addEventListener('unhandledrejection', (event) => {
  try {
    if (event && event.reason) {
      const reason = event.reason;
      const message = reason.message || reason.toString() || '';
      if (typeof message === 'string' && message.includes('Extension context invalidated')) {
        extensionContextValid = false;
        event.preventDefault();
        return false;
      }
    }
  } catch (e) {
    // Ignore errors in error handler
  }
});

// Additional protection: wrap setTimeout to catch errors in callbacks
(function() {
  const originalSetTimeout = window.setTimeout;
  window.setTimeout = function(callback, delay) {
    if (typeof callback === 'function') {
      const wrappedCallback = function() {
        try {
          return callback.apply(this, arguments);
        } catch (error) {
          if (error && error.message && error.message.includes('Extension context invalidated')) {
            extensionContextValid = false;
          }
          // Don't rethrow - silently fail
        }
      };
      return originalSetTimeout.call(this, wrappedCallback, delay);
    }
    return originalSetTimeout.apply(this, arguments);
  };
})();

// Helper function to safely check if extension context is valid
function isExtensionContextValid() {
  // Check cached state first
  if (!extensionContextValid) return false;
  
  try {
    // Safely check if chrome exists and is accessible
    if (typeof chrome === 'undefined') {
      extensionContextValid = false;
      return false;
    }
    if (typeof chrome.runtime === 'undefined') {
      extensionContextValid = false;
      return false;
    }
    
    // Try to access chrome.runtime.id - this will throw if context is invalidated
    // We need to actually access it, not just check if it's defined
    try {
      const id = chrome.runtime.id;
      if (typeof id === 'undefined' || id === null) {
        extensionContextValid = false;
        return false;
      }
      return true;
    } catch (e) {
      extensionContextValid = false;
      return false;
    }
  } catch (e) {
    // Any error means context is invalid
    extensionContextValid = false;
    return false;
  }
}

// Initialize: check recording state and set up listeners
// Always try to initialize immediately, and also on DOMContentLoaded
console.log('🔴 [RECORDER] ===== STARTING INITIALIZATION =====');
console.log('🔴 [RECORDER] Content script loaded! readyState:', document.readyState, 'URL:', window.location.href, 'Frame:', window !== window.top ? 'IFRAME' : 'MAIN');
debugLog('Content script loaded, readyState:', document.readyState);

// Try immediate init
try {
  init();
} catch (e) {
  console.error('🔴 [RECORDER] Error in immediate init:', e);
  debugLog('Error in immediate init:', e);
}

// Also try when DOM is ready (in case page loads dynamically)
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    console.log('🔴 [RECORDER] DOMContentLoaded fired, re-initializing...');
    debugLog('DOMContentLoaded fired, re-initializing...');
    try {
      init();
    } catch (e) {
      console.error('🔴 [RECORDER] Error in DOMContentLoaded init:', e);
      debugLog('Error in DOMContentLoaded init:', e);
    }
  });
}

// Also try after a delay for slow-loading pages
setTimeout(() => {
  console.log('🔴 [RECORDER] Delayed init (2s)...');
  debugLog('Delayed init (2s)...');
  try {
    init();
  } catch (e) {
    console.error('🔴 [RECORDER] Error in delayed init:', e);
    debugLog('Error in delayed init:', e);
  }
}, 2000);

// Watch for dynamically created input fields (document-level listeners should catch them, but we log for debugging)
function watchForDynamicInputs() {
  try {
    // Find all existing inputs - document-level listeners should already catch them
    // We just log this for debugging purposes
    const inputs = document.querySelectorAll('input, textarea, [contenteditable="true"]');
    debugLog('Watched for dynamic inputs, found:', inputs.length, '(document-level listeners should handle them)');
  } catch (e) {
    debugLog('Error watching for dynamic inputs:', e);
  }
}

// Also inject into iframes
function injectIntoIframes() {
  try {
    const iframes = document.querySelectorAll('iframe');
    iframes.forEach(iframe => {
      try {
        // Try to access iframe content (may fail due to cross-origin)
        const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
        if (iframeDoc && iframeDoc !== document) {
          // Inject into iframe - document-level listeners will handle all inputs
          setupEventListenersInDocument(iframeDoc);
        }
      } catch (e) {
        // Cross-origin iframe, can't access - this is normal
      }
    });
  } catch (e) {
    // Ignore errors
  }
}

// Track which documents already have listeners attached
const documentsWithListeners = new WeakSet();

// Setup event listeners in a specific document (for iframe support)
function setupEventListenersInDocument(doc = document) {
  // Prevent attaching listeners multiple times to the same document
  if (documentsWithListeners.has(doc)) {
    debugLog('Listeners already attached to document, skipping:', doc.URL || 'main document');
    return;
  }
  
  try {
    // Mark this document as having listeners
    documentsWithListeners.add(doc);
    
    // Wrap all event handlers to prevent errors from escaping
    // Listen for clicks - use capture phase to catch all clicks
    // Also use passive: false to ensure we can preventDefault if needed
    try {
      // Only listen to 'click' events, not 'mousedown' to avoid duplicate recording
      const clickHandler = safeEventHandler(handleClick);
      doc.addEventListener('click', clickHandler, { capture: true, passive: true });
      debugLog('Click listeners registered (click only, not mousedown) for:', doc.URL || 'main document');
    } catch (e) {
      debugLog('Error registering click listener:', e);
    }
    
    // Listen for typing in input fields
    try {
      doc.addEventListener('keydown', safeEventHandler(handleTyping), { capture: true, passive: true });
      doc.addEventListener('keyup', safeEventHandler(handleTyping), { capture: true, passive: true });
    } catch (e) {
      debugLog('Error registering typing listener:', e);
    }
    
    // DISABLED: Form change recording completely excluded
    // "Changed field" steps will never be recorded
    // try {
    //   doc.addEventListener('change', safeEventHandler(handleFormChange), { capture: true, passive: true });
    //   doc.addEventListener('input', safeEventHandler(handleFormChange), { capture: true, passive: true });
    // } catch (e) {
    //   debugLog('Error registering form change listener:', e);
    // }
    
    // Listen for keyboard events (Enter key, etc.)
    try {
      doc.addEventListener('keydown', safeEventHandler(handleKeyDown), { capture: true, passive: true });
    } catch (e) {
      debugLog('Error registering keydown listener:', e);
    }
    
    // Listen for copy events
    try {
      doc.addEventListener('copy', safeEventHandler(handleCopy), { capture: true, passive: true });
    } catch (e) {
      debugLog('Error registering copy listener:', e);
    }
    
    // Listen for paste events
    try {
      doc.addEventListener('paste', safeEventHandler(handlePaste), { capture: true, passive: true });
    } catch (e) {
      debugLog('Error registering paste listener:', e);
    }
    
    debugLog('Event listeners registered for document:', doc.URL || 'main document');
  } catch (error) {
    // Catch any error during setup
    if (error && error.message && error.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
    debugLog('Error in setupEventListenersInDocument:', error);
  }
}

async function init() {
  console.log('🔴 [RECORDER] Initializing content script...');
  debugLog('Initializing content script...');
  try {
    // Check if extension context is valid before any chrome API calls
    if (!isExtensionContextValid()) {
      console.warn('🔴 [RECORDER] Extension context invalid, aborting init');
      debugLog('Extension context invalid, aborting init');
      return;
    }

    // Check if recording is enabled - wrap in try-catch in case context becomes invalid
    try {
      const { recordingEnabled: enabled } = await chrome.storage.local.get(['recordingEnabled']);
      recordingEnabled = enabled || false;
      console.log('🔴 [RECORDER] Recording enabled:', recordingEnabled);
      debugLog('Recording enabled:', recordingEnabled);
    } catch (error) {
      console.error('🔴 [RECORDER] Error getting recording state:', error);
      debugLog('Error getting recording state:', error);
      // Context might have been invalidated, just return
      return;
    }

    // Listen for recording state changes from popup
    try {
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        try {
          try {
            if (!isExtensionContextValid()) {
              return false;
            }
          } catch (e) {
            return false;
          }

          if (message.type === 'RECORDING_STATE_CHANGED') {
            recordingEnabled = message.enabled;
            sendResponse({ success: true });
          } else if (message.type === 'ADD_HIGHLIGHT') {
            // Only add highlight in main frame, not in iframes (to avoid duplicates)
            if (window === window.top) {
              addHighlightOverlay(message.position);
            }
            sendResponse({ success: true });
          } else if (message.type === 'REMOVE_HIGHLIGHT') {
            // Remove highlight from all frames
            removeHighlightOverlay();
            sendResponse({ success: true });
          } else if (message.type === 'CROP_AND_ZOOM_SCREENSHOT') {
            // Crop and zoom screenshot to focus on clicked element
            cropAndZoomScreenshot(message.screenshotDataUrl, message.position, message.zoomLevel)
              .then(croppedScreenshot => {
                sendResponse({ croppedScreenshot: croppedScreenshot });
              })
              .catch(error => {
                console.error('Error cropping screenshot:', error);
                sendResponse({ croppedScreenshot: message.screenshotDataUrl }); // Return original
              });
            return true; // Keep channel open for async response
          }
          return true;
        } catch (error) {
          // Silently ignore errors - context might be invalidated
          return false;
        }
      });
    } catch (e) {
      // If we can't even set up the listener, context is invalid
    }

    // Set up event listeners on main document
    debugLog('Setting up event listeners on main document');
    setupEventListeners();
    debugLog('Event listeners set up');
    
    // Watch for dynamically created input fields (like command palettes)
    watchForDynamicInputs();
    
    // Also inject into iframes (for enterprise portals like Infor M3)
    debugLog('Injecting into iframes...');
    injectIntoIframes();
    
    // Watch for dynamically added iframes (document-level listeners will handle new inputs automatically)
    const observer = new MutationObserver(() => {
      injectIntoIframes();
      // Note: We don't need to attach listeners to new inputs because
      // document-level listeners in setupEventListenersInDocument already catch all events
    });
    
    try {
      observer.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true
      });
      debugLog('MutationObserver set up for iframe and input detection');
    } catch (e) {
      debugLog('Could not set up MutationObserver:', e);
      // Ignore if body doesn't exist yet
    }
    
    // Also try after a delay in case page loads dynamically
    setTimeout(() => {
      debugLog('Delayed iframe injection (1s)');
      injectIntoIframes();
    }, 1000);
    
    setTimeout(() => {
      debugLog('Delayed iframe injection (3s)');
      injectIntoIframes();
    }, 3000);
    
    console.log('🔴 [RECORDER] Init complete. Recording:', recordingEnabled);
    debugLog('Init complete. Recording:', recordingEnabled);
    
    // Add visual indicator to show extension is loaded
    addVisualIndicator();
  } catch (error) {
    if (error.message && error.message.includes('Extension context invalidated')) {
      console.log('Extension context invalidated during init');
    } else {
      console.error('Error during init:', error);
    }
  }
}

// Add visual indicator to show extension is loaded
function addVisualIndicator() {
  try {
    // Wait for body to exist
    if (!document.body) {
      debugLog('Body not ready, will retry indicator');
      setTimeout(addVisualIndicator, 500);
      return;
    }
    
    // Remove existing indicator if any
    const existing = document.getElementById('recorder-status-indicator');
    if (existing) existing.remove();
    
    const indicator = document.createElement('div');
    indicator.id = 'recorder-status-indicator';
    indicator.style.cssText = `
      position: fixed;
      bottom: 10px;
      right: 10px;
      padding: 8px 12px;
      background: ${recordingEnabled ? '#4CAF50' : '#9E9E9E'};
      color: white;
      border-radius: 4px;
      font-family: Arial, sans-serif;
      font-size: 12px;
      z-index: 999998;
      pointer-events: none;
      box-shadow: 0 2px 4px rgba(0,0,0,0.2);
    `;
    indicator.textContent = recordingEnabled ? '● Recording' : '○ Not Recording';
    document.body.appendChild(indicator);
    debugLog('Visual indicator added');
    
    // Update indicator when recording state changes
    const updateIndicator = () => {
      if (indicator) {
        indicator.style.background = recordingEnabled ? '#4CAF50' : '#9E9E9E';
        indicator.textContent = recordingEnabled ? '● Recording' : '○ Not Recording';
      }
    };
    
    // Check recording state periodically
    setInterval(async () => {
      try {
        if (isExtensionContextValid()) {
          const { recordingEnabled: enabled } = await chrome.storage.local.get(['recordingEnabled']);
          if (enabled !== recordingEnabled) {
            recordingEnabled = enabled || false;
            updateIndicator();
          }
        }
      } catch (e) {
        // Ignore
      }
    }, 1000);
  } catch (e) {
    debugLog('Could not add visual indicator:', e);
  }
}

// Safe wrapper for event handlers that prevents any errors from escaping
function safeEventHandler(handler) {
  // Capture the flag value at creation time to avoid accessing it later
  const isValid = extensionContextValid;
  
  return function(event) {
    try {
      // Quick check using captured value
      if (!isValid || !extensionContextValid) return;
      
      try {
        return handler.call(this, event);
      } catch (error) {
        // Catch any error from the handler
        if (error && error.message && error.message.includes('Extension context invalidated')) {
          extensionContextValid = false;
        }
        // Don't rethrow - silently fail
        return;
      }
    } catch (error) {
      // Ultimate catch-all
      if (error && error.message && error.message.includes('Extension context invalidated')) {
        extensionContextValid = false;
      }
      // Don't rethrow - silently fail
      return;
    }
  };
}

function setupEventListeners() {
  // Use the shared function for main document
  setupEventListenersInDocument(document);
}

// Track typing state per element
const typingState = new WeakMap();
const TYPING_DEBOUNCE_MS = 1500; // Wait 1.5 seconds after last keystroke before recording

// Helper to get the actual target element, even if it's inside Shadow DOM
function getActualTarget(event) {
  let target = event.target;
  
  // If target is inside Shadow DOM, try to get the host element
  if (target && target.getRootNode) {
    const root = target.getRootNode();
    if (root && root.host) {
      // Element is inside Shadow DOM, use the host
      target = root.host;
    }
  }
  
  // Also check composedPath for Shadow DOM elements
  if (event.composedPath && event.composedPath().length > 0) {
    const path = event.composedPath();
    // Get the first actual element (not document/fragment)
    for (let i = 0; i < path.length; i++) {
      const node = path[i];
      if (node && node.nodeType === 1) { // ELEMENT_NODE
        target = node;
        break;
      }
    }
  }
  
  return target;
}

// Handle click events
function handleClick(event) {
  // IMPORTANT: We ONLY record events, we NEVER prevent default or stop propagation
  // This ensures we don't interfere with normal page behavior
  
  // SYNCHRONOUS LOCK: Check if this exact event is already being processed
  // This prevents the same event from being processed multiple times even if it bubbles
  if (processingEvents.has(event)) {
    console.log('🔴 [RECORDER] Event already being processed, ignoring duplicate');
    return;
  }
  
  // Only process clicks in the frame where the target element actually is
  // This prevents duplicate processing when events bubble across frames
  try {
    const targetElement = event.target;
    if (targetElement && targetElement.ownerDocument !== document) {
      // Event target is in a different document (different frame), ignore it
      // The frame where the target actually is will process it
      debugLog('Click target is in different frame, ignoring (will be processed by target frame)');
      return;
    }
  } catch (e) {
    // If we can't check, continue processing (better to record than miss)
    debugLog('Could not check frame ownership, continuing:', e);
  }
  
  // Mark this event as being processed immediately (synchronous lock)
  processingEvents.add(event);
  
  // Always log clicks for debugging (even if not recording)
  console.log('🔴 [RECORDER] Click detected! recording:', recordingEnabled, 'context valid:', extensionContextValid);
  console.log('🔴 [RECORDER] Click target:', event.target?.tagName, event.target?.id || event.target?.className);
  
  // Fastest path - check cached flag first, no Chrome API access
  // DO NOT call isExtensionContextValid() here - it accesses Chrome APIs and can throw
  if (!recordingEnabled) {
    console.log('🔴 [RECORDER] Click ignored - recording is disabled');
    debugLog('Click ignored - recording:', recordingEnabled, 'context valid:', extensionContextValid);
    return; // Exit early, don't interfere with event
  }
  
  if (!extensionContextValid) {
    console.log('🔴 [RECORDER] Click ignored - extension context invalid');
    debugLog('Click ignored - extension context invalid');
    return; // Exit early, don't interfere with event
  }
  
  try {
    // Get actual target, handling Shadow DOM
    let element = getActualTarget(event);
    
    // If we clicked on something inside a button, get the button element instead
    // This ensures we capture the button text, not nested element text
    if (element.tagName !== 'BUTTON' && element.type !== 'button' && element.type !== 'submit' && element.type !== 'reset') {
      const buttonParent = element.closest('button');
      if (buttonParent) {
        element = buttonParent;
        debugLog('Click was inside button, using button element instead');
      } else {
        // Also check for input buttons
        const inputButtonParent = element.closest('input[type="button"], input[type="submit"], input[type="reset"]');
        if (inputButtonParent) {
          element = inputButtonParent;
          debugLog('Click was inside input button, using input element instead');
        }
      }
    }
    
    console.log('🔴 [RECORDER] Processing click on:', element.tagName, element.id || element.className, 'Shadow DOM:', element.getRootNode && element.getRootNode().host ? 'yes' : 'no');
    debugLog('Click detected on:', element.tagName, element.id || element.className);
    
    // Filter out invalid/false positive clicks
    if (!isValidClick(element, event)) {
      console.log('🔴 [RECORDER] Invalid click ignored (hidden, zero size, or programmatic)');
      debugLog('Invalid click ignored');
      return;
    }
    
    // Check for duplicate actions (same element clicked within short time window)
    if (isDuplicateAction('click', element, event)) {
      console.log('🔴 [RECORDER] Duplicate click ignored at handler level');
      debugLog('Duplicate click ignored at handler level');
      return;
    }
    
    // Get better text/label for the clicked element
    const elementText = getElementText(element);
    
    const step = createStep('click', element);
    
    console.log('🔴 [RECORDER] Step created:', step ? 'YES' : 'NO');
    
    if (step) {
      // Add the text/label for the clicked element
      step.actionLabel = elementText;
      step.element.clickedText = elementText;
      
      // Add a unique ID to the step for deduplication (include frame info and precise timestamp)
      const frameInfo = window !== window.top ? 'iframe' : 'main';
      const preciseTime = Date.now();
      step._stepId = `${step.actionType}:${step.element.id || step.element.selector}:${frameInfo}:${preciseTime}`;
      step._frameInfo = frameInfo;
      step._clickTime = preciseTime;
      
      console.log('🔴 [RECORDER] Sending click step to background:', step.actionLabel, 'ID:', step._stepId, 'Frame:', frameInfo);
      console.log('🔴 [RECORDER] Step element:', step.element.tagName, step.element.id || step.element.selector);
      debugLog('Sending click step to background');
      
      // Add highlight immediately using the current element position (most accurate)
      // This ensures the highlight is in the right place before screenshot
      const currentRect = element.getBoundingClientRect();
      addHighlightOverlay({
        left: Math.round(currentRect.left),
        top: Math.round(currentRect.top),
        width: Math.round(currentRect.width),
        height: Math.round(currentRect.height)
      });
      
      // Send immediately (deduplication happens in sendStepToBackground)
      sendStepToBackground(step);
    }
  } catch (error) {
    console.error('🔴 [RECORDER] Error in handleClick:', error);
    debugLog('Error in handleClick:', error);
    if (error.message && error.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
  } finally {
    // Clean up: Remove event from processing set after a short delay
    // This allows the same event object to be reused if needed, but prevents immediate duplicates
    setTimeout(() => {
      try {
        processingEvents.delete(event);
      } catch (e) {
        // Ignore cleanup errors
      }
    }, 100);
  }
  
  // CRITICAL: We do NOT call event.preventDefault() or event.stopPropagation()
  // This allows the normal click behavior to proceed
}

// Handle typing events
function handleTyping(event) {
  // Fastest path - check cached flag first, no Chrome API access
  // DO NOT call isExtensionContextValid() here - it accesses Chrome APIs and can throw
  if (!recordingEnabled || !extensionContextValid) return;
  
  // Wrap entire function in try-catch to prevent any errors from escaping
  try {
    // Get actual target, handling Shadow DOM
    const element = getActualTarget(event);
    
    // Only track typing in input, textarea, or contenteditable elements
    if (element.tagName === 'INPUT' || 
        element.tagName === 'TEXTAREA' || 
        element.isContentEditable) {
      
      // Skip special keys - but allow typing when Ctrl/Cmd is pressed (for shortcuts like Ctrl+R)
      // We'll record the shortcut separately in handleKeyDown
      if (event.key === 'Enter' || 
          event.key === 'Tab' || 
          event.key === 'Escape' ||
          event.key === 'ArrowUp' || 
          event.key === 'ArrowDown' || 
          event.key === 'ArrowLeft' || 
          event.key === 'ArrowRight') {
        return;
      }
      
      // Skip if Ctrl/Cmd is pressed (handled by handleKeyDown for shortcuts)
      if ((event.ctrlKey || event.metaKey) && event.key.length === 1) {
        // This is likely a shortcut, skip typing detection
        return;
      }
      
      // Initialize typing state for this element
      if (!typingState.has(element)) {
        // Store the initial value when user first starts typing
        const initialValue = element.value || element.textContent || '';
        typingState.set(element, {
          initialValue: initialValue, // Value when typing started
          lastValue: initialValue,     // Last recorded value
          timeout: null,
          isTyping: false
        });
      }
      
      const state = typingState.get(element);
      
      // Mark that user is actively typing
      state.isTyping = true;
      
      // Clear previous timeout
      if (state.timeout) {
        clearTimeout(state.timeout);
      }
      
      // Wait for typing to finish (1.5 seconds after last keystroke)
      // This ensures we capture the complete text, not partial chunks
      state.timeout = setTimeout((function(validFlag, currentElement, elementState) {
        return function() {
          // Use the captured flag value, don't check Chrome APIs
          if (!validFlag) return;
          
          try {
            // Double-check flag (still no Chrome API access)
            if (!extensionContextValid) return;
            
            try {
              // Get the final value after user stopped typing
              const finalValue = currentElement.value || currentElement.textContent || '';
              
              // Calculate what was typed from the initial value (when typing started)
              const typedText = finalValue.substring(elementState.initialValue.length);
              
              // Only record if there's new text and we haven't already recorded it
              if (typedText.length > 0 && typedText !== elementState.lastValue.substring(elementState.initialValue.length)) {
                const step = createStep('type', currentElement);
                if (step) {
                  step.actionLabel = `Type: "${typedText}"`;
                  step.element.typedText = typedText;
                  step.element.currentValue = finalValue.substring(0, 200);
                  sendStepToBackground(step);
                }
                
                // Update state - mark that we've recorded this typing session
                elementState.lastValue = finalValue;
                elementState.initialValue = finalValue; // Reset for next typing session
                elementState.isTyping = false;
              }
            } catch (error) {
              if (error && error.message && error.message.includes('Extension context invalidated')) {
                extensionContextValid = false;
              }
            }
          } catch (error) {
            if (error && error.message && error.message.includes('Extension context invalidated')) {
              extensionContextValid = false;
            }
          }
        };
      })(extensionContextValid, element, state), TYPING_DEBOUNCE_MS);
    }
  } catch (error) {
    // Catch any error that might escape
    if (error && error.message && error.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
  }
}

// Handle form field changes
function handleFormChange(event) {
  // COMPLETELY DISABLED - Form change recording excluded
  // "Changed field" steps will never be recorded
  return;
}

// Handle keyboard events (especially Enter key and shortcuts)
function handleKeyDown(event) {
  // Fastest path - check cached flag first, no Chrome API access
  // DO NOT call isExtensionContextValid() here - it accesses Chrome APIs and can throw
  if (!recordingEnabled || !extensionContextValid) return;
  
  try {
    // Record keyboard shortcuts (Ctrl+R, Ctrl+K, etc.)
    if ((event.ctrlKey || event.metaKey) && event.key) {
      const shortcutKey = event.key.toLowerCase();
      // Common shortcuts to record
      if (shortcutKey === 'r' || shortcutKey === 'k' || shortcutKey === 'p' || shortcutKey === 'f') {
        console.log('🔴 [RECORDER] Keyboard shortcut detected:', (event.ctrlKey ? 'Ctrl' : 'Cmd') + '+' + event.key.toUpperCase());
        debugLog('Keyboard shortcut:', (event.ctrlKey ? 'Ctrl' : 'Cmd') + '+' + event.key.toUpperCase());
        
        // Get the active element or document body
        const element = document.activeElement || document.body;
        const step = createStep('keyboard_shortcut', element);
        
        if (step) {
          step.actionLabel = `${event.ctrlKey ? 'Ctrl' : 'Cmd'}+${event.key.toUpperCase()}`;
          step.element.shortcut = `${event.ctrlKey ? 'Ctrl' : 'Cmd'}+${event.key.toUpperCase()}`;
          sendStepToBackground(step);
        }
        
        // Also set up a delayed observer for dynamically created inputs (like command palettes)
        setTimeout(() => {
          watchForDynamicInputs();
        }, 100);
      }
    }
    
    // Record Enter key presses (after a short delay to capture the result)
    if (event.key === 'Enter' || event.keyCode === 13) {
      // Get actual target, handling Shadow DOM
      const element = getActualTarget(event);
      
      // Only record for input, textarea, or contenteditable elements
      if (element.tagName === 'INPUT' || 
          element.tagName === 'TEXTAREA' || 
          element.isContentEditable) {
        
        // Check if there's a pending typing action for this element
        // If so, wait for it to complete first to maintain correct order
        const state = typingState.get(element);
        const hasPendingTyping = state && state.timeout;
        
        if (hasPendingTyping) {
          // Clear the pending timeout and trigger typing action immediately
          clearTimeout(state.timeout);
          state.timeout = null;
          
          // Trigger typing action immediately with the complete text
          try {
            if (extensionContextValid) {
              const finalValue = element.value || element.textContent || '';
              // Calculate what was typed from the initial value (when typing started)
              const typedText = finalValue.substring(state.initialValue.length);
              
              if (typedText.length > 0) {
                const step = createStep('type', element);
                if (step) {
                  step.actionLabel = `Type: "${typedText}"`;
                  step.element.typedText = typedText;
                  step.element.currentValue = finalValue.substring(0, 200);
                  
                  // Add highlight immediately using the current element position
                  const currentRect = element.getBoundingClientRect();
                  addHighlightOverlay({
                    left: Math.round(currentRect.left),
                    top: Math.round(currentRect.top),
                    width: Math.round(currentRect.width),
                    height: Math.round(currentRect.height)
                  });
                  
                  sendStepToBackground(step);
                }
                
                // Update state - mark that we've recorded this typing session
                state.lastValue = finalValue;
                state.initialValue = finalValue; // Reset for next typing session
                state.isTyping = false;
              }
            }
          } catch (error) {
            if (error && error.message && error.message.includes('Extension context invalidated')) {
              extensionContextValid = false;
            }
          }
          
          // Now wait a bit longer before recording Enter to ensure typing is processed first
          setTimeout((function(validFlag, el) {
            return function() {
              if (!validFlag) return;
              
              try {
                if (!extensionContextValid) return;
                
                try {
                  const step = createStep('key_press_enter', el);
                  if (step) {
                    sendStepToBackground(step);
                  }
                } catch (error) {
                  if (error && error.message && error.message.includes('Extension context invalidated')) {
                    extensionContextValid = false;
                  }
                }
              } catch (error) {
                if (error && error.message && error.message.includes('Extension context invalidated')) {
                  extensionContextValid = false;
                }
              }
            };
          })(extensionContextValid, element), 200); // Longer delay to ensure typing is recorded first
        } else {
          // No pending typing, record Enter normally
          setTimeout((function(validFlag, el) {
            return function() {
              if (!validFlag) return;
              
              try {
                if (!extensionContextValid) return;
                
                try {
                  const step = createStep('key_press_enter', el);
                  if (step) {
                    sendStepToBackground(step);
                  }
                } catch (error) {
                  if (error && error.message && error.message.includes('Extension context invalidated')) {
                    extensionContextValid = false;
                  }
                }
              } catch (error) {
                if (error && error.message && error.message.includes('Extension context invalidated')) {
                  extensionContextValid = false;
                }
              }
            };
          })(extensionContextValid, element), 100);
        }
      }
    }
  } catch (error) {
    if (error && error.message && error.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
  }
}

// Handle copy events
function handleCopy(event) {
  // Fastest path - check cached flag first, no Chrome API access
  // DO NOT call isExtensionContextValid() here - it accesses Chrome APIs and can throw
  if (!recordingEnabled || !extensionContextValid) return;
  
  try {
    // Get actual target, handling Shadow DOM
    const element = getActualTarget(event);
    const step = createStep('copy', element);
    
    if (step) {
      // Add copied text if available
      try {
        const selection = window.getSelection();
        if (selection && selection.toString().trim()) {
          step.element.copiedText = selection.toString().trim().substring(0, 200);
        }
      } catch (e) {
        // Ignore errors accessing selection
      }
      sendStepToBackground(step);
    }
  } catch (error) {
    if (error.message && error.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
  }
}

// Handle paste events
function handlePaste(event) {
  // Fastest path - check cached flag first, no Chrome API access
  // DO NOT call isExtensionContextValid() here - it accesses Chrome APIs and can throw
  if (!recordingEnabled || !extensionContextValid) return;
  
  try {
    // Get actual target, handling Shadow DOM
    const element = getActualTarget(event);
    
    // Only record for input, textarea, or contenteditable elements
    if (element.tagName === 'INPUT' || 
        element.tagName === 'TEXTAREA' || 
        element.isContentEditable) {
      
      // Small delay to capture the state after paste is processed
      setTimeout((function(validFlag) {
        return function() {
          // Use captured flag value, don't check Chrome APIs
          if (!validFlag) return;
          
          try {
            // Double-check flag (still no Chrome API access)
            if (!extensionContextValid) return;
            
            try {
              const step = createStep('paste', element);
              if (step) {
                // Try to get pasted text
                try {
                  if (element.value !== undefined) {
                    step.element.pastedValue = String(element.value).substring(0, 200);
                  } else if (element.textContent) {
                    step.element.pastedText = element.textContent.trim().substring(0, 200);
                  }
                } catch (e) {
                  // Ignore errors accessing element properties
                }
                sendStepToBackground(step);
              }
            } catch (error) {
              if (error && error.message && error.message.includes('Extension context invalidated')) {
                extensionContextValid = false;
              }
            }
          } catch (error) {
            if (error && error.message && error.message.includes('Extension context invalidated')) {
              extensionContextValid = false;
            }
          }
        };
      })(extensionContextValid), 100);
    }
  } catch (error) {
    if (error && error.message && error.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
  }
}

// Get meaningful text/label from an element
function getElementText(element) {
  try {
  // Try aria-label first
  if (element.getAttribute('aria-label')) {
    return element.getAttribute('aria-label').trim();
  }
  
    // Try aria-labelledby - get text from referenced element
    const ariaLabelledBy = element.getAttribute('aria-labelledby');
    if (ariaLabelledBy) {
      const labelledByElement = document.getElementById(ariaLabelledBy);
      if (labelledByElement) {
        const labelText = labelledByElement.textContent?.trim();
        if (labelText) return labelText.substring(0, 100);
      }
    }
    
    // Try aria-describedby - get text from referenced element
    const ariaDescribedBy = element.getAttribute('aria-describedby');
    if (ariaDescribedBy) {
      const describedByElement = document.getElementById(ariaDescribedBy);
      if (describedByElement) {
        const descText = describedByElement.textContent?.trim();
        if (descText && descText.length < 100) return descText.substring(0, 100);
      }
    }
    
    // For inputs and textareas, try to find associated label
    if (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT') {
      // PRIORITY 1: Try title attribute FIRST (often contains human-readable label)
      if (element.title) {
        const titleText = element.title.trim();
        if (titleText && titleText.length > 0) {
          return titleText.substring(0, 100);
        }
      }
      
      // PRIORITY 2: Check if input is inside a label element
      let labelElement = element.closest('label');
      if (labelElement) {
        const labelText = labelElement.textContent?.trim();
        if (labelText && labelText.length > 0 && labelText.length < 200) {
          // Remove the input's value/id from label text if it's included
          let cleanText = labelText.replace(element.value || '', '').trim();
          cleanText = cleanText.replace(element.id || '', '').trim();
          if (cleanText) return cleanText.substring(0, 100);
        }
      }
      
      // PRIORITY 3: Try to find label with 'for' attribute matching this input's id
      if (element.id) {
        labelElement = document.querySelector(`label[for="${element.id}"]`);
        if (labelElement) {
          const labelText = labelElement.textContent?.trim();
          if (labelText) {
            // Remove the id from label text if it's included
            const cleanText = labelText.replace(element.id, '').trim();
            if (cleanText) return cleanText.substring(0, 100);
            return labelText.substring(0, 100);
          }
        }
      }
      
      // PRIORITY 4: Look for nearby label text (preceding sibling or parent text)
      // Check for text in parent container that might be a label
      let parent = element.parentElement;
      let foundLabel = null;
      
      // Look through parent hierarchy for label text
      let currentParent = parent;
      let depth = 0;
      while (currentParent && depth < 3) { // Check up to 3 levels up
        // Check for preceding sibling elements
        let sibling = currentParent.previousElementSibling;
        while (sibling && !foundLabel) {
          const siblingText = sibling.textContent?.trim();
          if (siblingText) {
            // Check if it looks like a label (not a code, reasonable length)
            const isCode = /^[A-Z0-9_]{2,10}$/.test(siblingText);
            if (!isCode && siblingText.length > 0 && siblingText.length < 100) {
              // Check if it contains common label words or looks descriptive
              const lowerText = siblingText.toLowerCase();
              if (lowerText.length > 2 && !lowerText.match(/^[0-9]+$/)) {
                foundLabel = siblingText;
                break;
              }
            }
          }
          sibling = sibling.previousElementSibling;
        }
        
        // Check for label element in parent
        if (!foundLabel && currentParent.tagName === 'LABEL') {
          const labelText = currentParent.textContent?.trim();
          if (labelText) {
            // Remove the input's id/value from label text
            let cleanText = labelText.replace(element.id || '', '').trim();
            cleanText = cleanText.replace(element.value || '', '').trim();
            if (cleanText && cleanText.length < 100) {
              foundLabel = cleanText;
              break;
            }
          }
        }
        
        // Check parent's text content for label-like text
        if (!foundLabel) {
          const parentText = currentParent.textContent?.trim();
          if (parentText) {
            // Try to find text that might be a label (before the input code/id)
            const elementId = (element.id || '').trim();
            if (elementId && parentText.includes(elementId)) {
              // Get text before the code
              const parts = parentText.split(elementId);
              if (parts[0]) {
                const beforeText = parts[0].trim();
                // Get the last word or phrase (likely the label)
                const words = beforeText.split(/\s+/);
                const lastWords = words.slice(-3).join(' ').trim(); // Last 3 words
                if (lastWords && lastWords.length > 0 && lastWords.length < 50 &&
                    !/^[A-Z0-9_]{2,10}$/.test(lastWords)) {
                  foundLabel = lastWords;
                  break;
                }
              }
            }
          }
        }
        
        currentParent = currentParent.parentElement;
        depth++;
      }
      
      if (foundLabel) {
        return foundLabel.substring(0, 100);
      }
      
      // Check for preceding sibling
      if (parent) {
        const prevSibling = element.previousElementSibling;
        if (prevSibling) {
          if (prevSibling.tagName === 'LABEL') {
            const labelText = prevSibling.textContent?.trim();
            if (labelText) return labelText.substring(0, 100);
          } else {
            const siblingText = prevSibling.textContent?.trim();
            // Use if it looks like a label (short, not a code)
            if (siblingText && siblingText.length < 50 && siblingText.length > 0 && 
                !/^[A-Z0-9_]{2,10}$/.test(siblingText)) {
              return siblingText.substring(0, 100);
            }
          }
        }
      }
      
      // PRIORITY 5: Try placeholder (often descriptive)
      if (element.placeholder) {
        return element.placeholder.trim();
      }
      
      // PRIORITY 6: Try data attributes that might contain labels
      const dataLabel = element.getAttribute('data-label') || 
                       element.getAttribute('data-name') ||
                       element.getAttribute('data-title');
      if (dataLabel) {
        const labelText = dataLabel.trim();
        if (labelText && !/^[A-Z0-9_]{2,10}$/.test(labelText)) {
          return labelText.substring(0, 100);
        }
      }
      
      // PRIORITY 7: Try name attribute (but check if it looks like a code)
      if (element.name) {
        const nameText = element.name.trim();
        // If name looks like a code, skip it and continue to type description
        if (!/^[A-Z0-9_]{2,10}$/.test(nameText)) {
          return nameText;
        }
        // If it's a code, don't use it - continue to type description
      }
      
      // PRIORITY 8: Try id attribute (but only if it doesn't look like a code)
      if (element.id) {
        const idText = element.id.trim();
        // Check if ID looks like a code (all caps, 2-10 chars) - if so, skip it
        if (!/^[A-Z0-9_]{2,10}$/.test(idText)) {
          return idText;
        }
        // If it is a code, don't use it - continue to type description only
      }
      
      // Try value (for buttons, checkboxes, etc.)
      if (element.value && (element.type === 'button' || element.type === 'submit' || element.type === 'reset')) {
        return element.value.trim().substring(0, 100);
      }
      
      // PRIORITY 9: For inputs, try to get type-specific description
      // If we got here, we couldn't find a good label, so just use the type
      // DO NOT combine with code-like IDs or names
      if (element.type) {
        const typeMap = {
          'text': 'Text field',
          'email': 'Email field',
          'password': 'Password field',
          'number': 'Number field',
          'tel': 'Phone field',
          'url': 'URL field',
          'search': 'Search field',
          'date': 'Date field',
          'time': 'Time field',
          'datetime-local': 'Date/time field',
          'checkbox': 'Checkbox',
          'radio': 'Radio button',
          'file': 'File input',
          'submit': 'Submit button',
          'button': 'Button',
          'reset': 'Reset button'
        };
        const typeDescription = typeMap[element.type] || `${element.type} input`;
        
        // Only combine with name/id if they DON'T look like codes
        if (element.name && !/^[A-Z0-9_]{2,10}$/.test(element.name.trim())) {
          return `${element.name} (${typeDescription})`;
        }
        if (element.id && !/^[A-Z0-9_]{2,10}$/.test(element.id.trim())) {
          return `${element.id} (${typeDescription})`;
        }
        // Just return the type description without the code
        return typeDescription;
      }
    }
    
    // For other elements, prioritize title over name/id
    // Try title attribute first (often contains human-readable label)
  if (element.title) {
    return element.title.trim();
  }
  
    // Try name attribute (but check if it looks like a code)
    if (element.name) {
      const nameText = element.name.trim();
      // If name looks like a code (all caps, short), prefer title if available
      // But if no title, use name anyway
      return nameText;
    }
    
    // Try id attribute (but only if it doesn't look like a code)
    if (element.id) {
      const idText = element.id.trim();
      // Check if ID looks like a code (all caps, 2-10 chars) - if so, skip it
      if (!/^[A-Z0-9_]{2,10}$/.test(idText)) {
        return idText;
      }
      // If it is a code, continue to look for better options
    }
    
    // For buttons, get text content (prioritize direct text, avoid parent container text)
    if (element.tagName === 'BUTTON' || element.type === 'button' || element.type === 'submit' || element.type === 'reset') {
      // First try value attribute (for input buttons) - this is the most reliable
      if (element.value) {
        const valueText = element.value.trim();
        if (valueText) return valueText.substring(0, 100);
      }
      
      // Try to get text from direct child text nodes only (not deeply nested)
      // This avoids getting text from modal/dialog containers
      let directText = '';
      for (let child of element.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = child.textContent?.trim();
          if (text) {
            directText += (directText ? ' ' : '') + text;
          }
        } else if (child.nodeType === Node.ELEMENT_NODE && 
                   (child.tagName === 'SPAN' || child.tagName === 'DIV' || child.tagName === 'I' || child.tagName === 'EM' || child.tagName === 'STRONG')) {
          // Get text from simple inline elements
          const childText = child.textContent?.trim();
          if (childText && childText.length < 50) { // Only short text (likely button label)
            directText += (directText ? ' ' : '') + childText;
          }
        }
      }
      
      if (directText) {
        const cleanText = directText.replace(/\s+/g, ' ').trim();
        // Only use if it's short (buttons shouldn't have very long text)
        if (cleanText.length > 0 && cleanText.length < 100 && cleanText.split(' ').length < 10) {
          return cleanText.substring(0, 100);
        }
      }
      
      // Try innerText (respects CSS visibility, better than textContent)
      if (element.innerText) {
        const innerText = element.innerText.trim();
        // Only use if it's reasonably short (buttons shouldn't have long text)
        if (innerText && innerText.length > 0 && innerText.length < 100) {
          // Clean up: remove extra whitespace and newlines
          const cleanText = innerText.replace(/\s+/g, ' ').trim();
          // Check word count - buttons usually have 1-3 words
          if (cleanText && cleanText.split(' ').length < 10) {
            return cleanText.substring(0, 100);
          }
        }
      }
      
      // Try textContent as fallback, but be very selective
      const textContent = element.textContent?.trim();
      if (textContent) {
        // Only use if it's short enough to be button text (not dialog content)
        if (textContent.length > 0 && textContent.length < 100) {
          // Clean up: remove extra whitespace and newlines
          const cleanText = textContent.replace(/\s+/g, ' ').trim();
          // Check if it looks like button text (not a long sentence)
          if (cleanText && cleanText.split(' ').length < 10) {
            return cleanText.substring(0, 100);
          }
        }
      }
      
      // Last resort: try aria-label or title
      if (element.getAttribute('aria-label')) {
        const ariaLabel = element.getAttribute('aria-label').trim();
        if (ariaLabel.length < 100) return ariaLabel.substring(0, 100);
      }
      if (element.title) {
        const title = element.title.trim();
        if (title.length < 100) return title.substring(0, 100);
      }
  }
  
  // For links, get text or href
  if (element.tagName === 'A') {
    const text = element.textContent?.trim();
    if (text) return text.substring(0, 100);
    if (element.href) return element.href;
  }
  
  // For images, get alt text
  if (element.tagName === 'IMG' && element.alt) {
    return element.alt.trim();
  }
    
    // Try id attribute as fallback
    if (element.id) {
      return element.id.trim();
    }
  
  // Try text content
  const text = element.textContent?.trim();
  if (text && text.length > 0 && text.length < 200) {
    return text.substring(0, 100);
  }
    
    // Last resort: tag name with type if available
    if (element.type) {
      return `${element.tagName.toLowerCase()} (${element.type})`;
    }
  
  // Fallback to tag name
  return element.tagName.toLowerCase();
  } catch (error) {
    console.error('Error getting element text:', error);
    // Ultimate fallback
    return element.tagName ? element.tagName.toLowerCase() : 'element';
  }
}

// Create a step object from an element and action type
function createStep(actionType, element) {
  try {
    // Get element information
    const tagName = element.tagName.toLowerCase();
    const id = element.id || null;
    const className = element.className || null;
    const name = element.name || null;
    const type = element.type || null;
    const value = element.value || null;
    const text = element.textContent?.trim().substring(0, 100) || null;
    
    // Try to get a meaningful selector
    const selector = generateSelector(element);

    // Get element position and dimensions for highlighting
    // Use getBoundingClientRect() which gives viewport-relative coordinates (perfect for fixed positioning)
    const rect = element.getBoundingClientRect();
    const position = {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      left: Math.round(rect.left),   // Viewport-relative (no scroll offset needed for fixed positioning)
      top: Math.round(rect.top),     // Viewport-relative (no scroll offset needed for fixed positioning)
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    };

    return {
      actionType,
      timestamp: new Date().toISOString(),
      url: window.location.href,
      element: {
        tagName,
        id,
        className: typeof className === 'string' ? className : null,
        name,
        type,
        value: value ? String(value).substring(0, 200) : null,
        text,
        selector,
        position
      }
    };
  } catch (error) {
    console.error('Error creating step:', error);
    return null;
  }
}

// Generate a simple selector for the element
function generateSelector(element) {
  if (element.id) {
    return `#${element.id}`;
  }
  
  if (element.className && typeof element.className === 'string') {
    const classes = element.className.split(' ').filter(c => c).slice(0, 2);
    if (classes.length > 0) {
      return `${element.tagName.toLowerCase()}.${classes.join('.')}`;
    }
  }
  
  if (element.name) {
    return `${element.tagName.toLowerCase()}[name="${element.name}"]`;
  }
  
  // Fallback to tag name with parent context
  const parent = element.parentElement;
  if (parent) {
    return `${element.tagName.toLowerCase()}`;
  }
  
  return element.tagName.toLowerCase();
}

// Safe wrapper for Chrome API calls that never throws
function safeChromeCall(fn) {
  if (!extensionContextValid) return null;
  
  try {
    // Check if chrome exists at all
    if (typeof chrome === 'undefined') {
      extensionContextValid = false;
      return null;
    }
    
    // Check if chrome.runtime exists
    if (typeof chrome.runtime === 'undefined') {
      extensionContextValid = false;
      return null;
    }
    
    // Try to access chrome.runtime.id - this will throw if context is invalidated
    try {
      const id = chrome.runtime.id;
      if (typeof id === 'undefined' || id === null) {
        extensionContextValid = false;
        return null;
      }
    } catch (e) {
      extensionContextValid = false;
      return null;
    }
    
    // Now try to execute the function
    try {
      return fn();
    } catch (e) {
      if (e && e.message && e.message.includes('Extension context invalidated')) {
        extensionContextValid = false;
      }
      return null;
    }
  } catch (e) {
    extensionContextValid = false;
    return null;
  }
}

// Send step to background script - NEVER throws, completely safe
// This function is designed to be called from anywhere, including setTimeout callbacks
function sendStepToBackground(step) {
  console.log('🔴 [RECORDER] sendStepToBackground called for:', step?.actionType, step?.actionLabel);
  
  // Fastest path - check cached flag first (no Chrome API access)
  if (!extensionContextValid) {
    console.log('🔴 [RECORDER] sendStepToBackground: context invalid');
    debugLog('sendStepToBackground: context invalid');
    return;
  }
  
  // Deduplication: Check if this exact step is already being sent
  const stepSignature = getStepSignature(step);
  if (stepSignature && pendingSends.has(stepSignature)) {
    console.log('🔴 [RECORDER] Step already pending, ignoring duplicate send:', stepSignature);
    debugLog('Step already pending, ignoring duplicate send');
    return;
  }
  
  // Mark this step as pending
  if (stepSignature) {
    pendingSends.add(stepSignature);
    // Remove from pending after 3 seconds (step should be sent by then)
    setTimeout(() => {
      try {
        pendingSends.delete(stepSignature);
      } catch (e) {
        // Ignore cleanup errors
      }
    }, 3000);
  }
  
  // Wrap everything in try-catch to prevent ANY error from escaping
  try {
    // Check if chrome exists at all (safest check)
    if (typeof chrome === 'undefined') {
      debugLog('sendStepToBackground: chrome undefined');
      extensionContextValid = false;
      return;
    }
    
    // Check if chrome.runtime exists
    if (typeof chrome.runtime === 'undefined') {
      debugLog('sendStepToBackground: chrome.runtime undefined');
      extensionContextValid = false;
      return;
    }
    
    // Try to access chrome.runtime.id - this will throw if context is invalidated
    // We MUST catch this synchronously
    let runtimeId;
    try {
      runtimeId = chrome.runtime.id;
      if (typeof runtimeId === 'undefined' || runtimeId === null) {
        debugLog('sendStepToBackground: runtime.id invalid');
        extensionContextValid = false;
        return;
      }
    } catch (e) {
      debugLog('sendStepToBackground: error accessing runtime.id:', e);
      // Context is invalidated - mark flag and return silently
      extensionContextValid = false;
      return;
    }
    
    // Now try to send message - wrap in try-catch
    try {
      console.log('🔴 [RECORDER] Sending message to background:', step.actionType, step.actionLabel);
      debugLog('Sending message to background:', step.actionType);
      const messagePromise = chrome.runtime.sendMessage({
        type: 'STEP_RECORDED',
        step
      });
      
      // Handle promise rejection safely
      if (messagePromise && typeof messagePromise.catch === 'function') {
        messagePromise.catch((error) => {
          console.error('🔴 [RECORDER] Error sending message:', error);
          debugLog('Error sending message:', error);
          if (error && error.message && error.message.includes('Extension context invalidated')) {
            extensionContextValid = false;
          }
        });
      }
      console.log('🔴 [RECORDER] Message sent successfully');
      debugLog('Message sent successfully');
    } catch (e) {
      debugLog('Exception sending message:', e);
      // If sendMessage itself throws synchronously, catch it here
      if (e && e.message && e.message.includes('Extension context invalidated')) {
        extensionContextValid = false;
      }
      // Return silently - don't throw
      return;
    }
  } catch (e) {
    debugLog('Unexpected error in sendStepToBackground:', e);
    // Ultimate catch-all - should never reach here, but just in case
    if (e && e.message && e.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
    // Return silently - NEVER throw
    return;
  }
}

// Add visual highlight overlay on the page
function addHighlightOverlay(position) {
  // Remove any existing overlay first (aggressive cleanup)
  removeHighlightOverlay();
  
  if (!position || position.left === undefined) {
    return;
  }
  
  // Double-check no overlay exists before creating
  if (document.getElementById('recorder-highlight-overlay')) {
    debugLog('Overlay already exists, removing it first');
    removeHighlightOverlay();
  }
  
  // Ensure body exists
  if (!document.body) {
    debugLog('Document body not available for highlight overlay');
    return;
  }
  
  // Create overlay element - simple border only, no circle or dot
  // Position from getBoundingClientRect() is viewport-relative, perfect for fixed positioning
  const overlay = document.createElement('div');
  overlay.id = 'recorder-highlight-overlay';
  
  overlay.style.cssText = `
    position: fixed;
    left: ${position.left}px;
    top: ${position.top}px;
    width: ${position.width || 50}px;
    height: ${position.height || 50}px;
    border: 3px solid #FF0000;
    border-radius: 4px;
    pointer-events: none;
    z-index: 999999;
    box-shadow: 0 0 0 1px rgba(255, 0, 0, 0.2);
  `;
  
  document.body.appendChild(overlay);
  debugLog('Highlight overlay added at:', position.left, position.top, 'size:', position.width, 'x', position.height);
}

// Remove highlight overlay
function removeHighlightOverlay() {
  // Remove all highlight overlays (in case there are multiple)
  const overlays = document.querySelectorAll('#recorder-highlight-overlay');
  overlays.forEach(overlay => {
    try {
      overlay.remove();
    } catch (e) {
      // Ignore errors
    }
  });
  
  // Also try to remove by class or other identifiers if they exist
  const allOverlays = document.querySelectorAll('[id*="recorder-highlight"]');
  allOverlays.forEach(overlay => {
    try {
      overlay.remove();
    } catch (e) {
      // Ignore errors
    }
  });
}

// Crop and zoom screenshot to focus on clicked element
async function cropAndZoomScreenshot(screenshotDataUrl, position, zoomLevel = 1.3) {
  return new Promise((resolve, reject) => {
    try {
      const img = new Image();
      img.onload = function() {
        try {
          // Calculate crop area - show about 1/4 of screen (subtle zoom, divides screen into ~4 sections)
          // Center the crop on the clicked element
          const screenWidth = img.width;
          const screenHeight = img.height;
          
          // Scale position coordinates to match screenshot dimensions
          // Screenshot may have different dimensions due to device pixel ratio
          const viewportWidth = window.innerWidth;
          const viewportHeight = window.innerHeight;
          const scaleX = screenWidth / viewportWidth;
          const scaleY = screenHeight / viewportHeight;
          
          // Scale the element position to screenshot coordinates
          const scaledLeft = position.left * scaleX;
          const scaledTop = position.top * scaleY;
          const scaledWidth = position.width * scaleX;
          const scaledHeight = position.height * scaleY;
          
          const cropWidth = Math.round(screenWidth / 2.5); // About 40% of screen width (~1/4 when zoomed)
          const cropHeight = Math.round(screenHeight / 2.5); // About 40% of screen height (~1/4 when zoomed)
          
          // Center the crop on the clicked element (using scaled coordinates)
          const elementCenterX = scaledLeft + (scaledWidth / 2);
          const elementCenterY = scaledTop + (scaledHeight / 2);
          
          // Calculate crop position to center element in crop area
          const cropX = Math.max(0, Math.min(screenWidth - cropWidth, Math.round(elementCenterX - (cropWidth / 2))));
          const cropY = Math.max(0, Math.min(screenHeight - cropHeight, Math.round(elementCenterY - (cropHeight / 2))));
          
          // Ensure minimum size
          if (cropWidth <= 0 || cropHeight <= 0) {
            resolve(screenshotDataUrl);
            return;
          }
          
          // Create canvas for cropping
          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = cropWidth;
          cropCanvas.height = cropHeight;
          const cropCtx = cropCanvas.getContext('2d');
          
          // Draw the cropped portion
          cropCtx.drawImage(
            img,
            cropX, cropY, cropWidth, cropHeight,  // Source rectangle
            0, 0, cropWidth, cropHeight           // Destination rectangle
          );
          
          // Create canvas for subtle zooming (1.3x - very subtle, divides screen into ~4 sections)
          const zoomCanvas = document.createElement('canvas');
          zoomCanvas.width = cropWidth * zoomLevel;
          zoomCanvas.height = cropHeight * zoomLevel;
          const zoomCtx = zoomCanvas.getContext('2d');
          
          // Use image smoothing for better quality when scaling up
          zoomCtx.imageSmoothingEnabled = true;
          zoomCtx.imageSmoothingQuality = 'high';
          
          // Draw the cropped image scaled up
          zoomCtx.drawImage(
            cropCanvas,
            0, 0, cropWidth, cropHeight,
            0, 0, cropWidth * zoomLevel, cropHeight * zoomLevel
          );
          
          // Convert to data URL with good quality
          const zoomedDataUrl = zoomCanvas.toDataURL('image/jpeg', 0.85);
          resolve(zoomedDataUrl);
        } catch (error) {
          console.error('Error processing screenshot:', error);
          // Return original if processing fails
          resolve(screenshotDataUrl);
        }
      };
      
      img.onerror = function() {
        console.error('Error loading screenshot image');
        // Return original if loading fails
        resolve(screenshotDataUrl);
      };
      
      img.src = screenshotDataUrl;
    } catch (error) {
      console.error('Error in cropAndZoomScreenshot:', error);
      // Return original if anything fails
      resolve(screenshotDataUrl);
    }
  });
}
