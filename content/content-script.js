// Content script for detecting user interactions
// Injected into every webpage to capture clicks and form field changes

let recordingEnabled = false;
let extensionContextValid = true;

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
init();

async function init() {
  try {
    // Check if extension context is valid before any chrome API calls
    if (!isExtensionContextValid()) {
      return;
    }

    // Check if recording is enabled - wrap in try-catch in case context becomes invalid
    try {
      const { recordingEnabled: enabled } = await chrome.storage.local.get(['recordingEnabled']);
      recordingEnabled = enabled || false;
    } catch (error) {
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
            addHighlightOverlay(message.position);
            sendResponse({ success: true });
          } else if (message.type === 'REMOVE_HIGHLIGHT') {
            removeHighlightOverlay();
            sendResponse({ success: true });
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

    // Set up event listeners
    setupEventListeners();
  } catch (error) {
    if (error.message && error.message.includes('Extension context invalidated')) {
      console.log('Extension context invalidated during init');
    } else {
      console.error('Error during init:', error);
    }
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
  // Wrap entire setup in try-catch to prevent errors during listener registration
  try {
    // Wrap all event handlers to prevent errors from escaping
    // Listen for clicks - use capture phase to catch all clicks
    try {
      document.addEventListener('click', safeEventHandler(handleClick), true);
    } catch (e) {
      // Ignore errors during listener registration
    }
    
    // Listen for typing in input fields
    try {
      document.addEventListener('keydown', safeEventHandler(handleTyping), true);
    } catch (e) {
      // Ignore errors during listener registration
    }
    
    // Listen for form field changes (input, textarea, select)
    try {
      document.addEventListener('change', safeEventHandler(handleFormChange), true);
      document.addEventListener('input', safeEventHandler(handleFormChange), true);
    } catch (e) {
      // Ignore errors during listener registration
    }
    
    // Listen for keyboard events (Enter key, etc.)
    try {
      document.addEventListener('keydown', safeEventHandler(handleKeyDown), true);
    } catch (e) {
      // Ignore errors during listener registration
    }
    
    // Listen for copy events
    try {
      document.addEventListener('copy', safeEventHandler(handleCopy), true);
    } catch (e) {
      // Ignore errors during listener registration
    }
    
    // Listen for paste events
    try {
      document.addEventListener('paste', safeEventHandler(handlePaste), true);
    } catch (e) {
      // Ignore errors during listener registration
    }
  } catch (error) {
    // Catch any error during setup
    if (error && error.message && error.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
  }
}

// Track typing state per element
const typingState = new WeakMap();

// Handle click events
function handleClick(event) {
  // Fastest path - check cached flag first, no Chrome API access
  // DO NOT call isExtensionContextValid() here - it accesses Chrome APIs and can throw
  if (!recordingEnabled || !extensionContextValid) return;
  
  try {
    const element = event.target;
    
    // Get better text/label for the clicked element
    const elementText = getElementText(element);
    
    const step = createStep('click', element);
    
    if (step) {
      // Add the text/label right after the action type
      step.actionLabel = elementText;
      step.element.clickedText = elementText;
      sendStepToBackground(step);
    }
  } catch (error) {
    if (error.message && error.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
  }
}

// Handle typing events
function handleTyping(event) {
  // Fastest path - check cached flag first, no Chrome API access
  // DO NOT call isExtensionContextValid() here - it accesses Chrome APIs and can throw
  if (!recordingEnabled || !extensionContextValid) return;
  
  // Wrap entire function in try-catch to prevent any errors from escaping
  try {
    const element = event.target;
    
    // Only track typing in input, textarea, or contenteditable elements
    if (element.tagName === 'INPUT' || 
        element.tagName === 'TEXTAREA' || 
        element.isContentEditable) {
      
      // Skip special keys - this code should never access Chrome APIs
      if (event.key === 'Enter' || 
          event.key === 'Tab' || 
          event.key === 'Escape' ||
          event.key === 'ArrowUp' || 
          event.key === 'ArrowDown' || 
          event.key === 'ArrowLeft' || 
          event.key === 'ArrowRight' ||
          event.ctrlKey || 
          event.metaKey) {
        return;
      }
      
      // Initialize typing state for this element
      if (!typingState.has(element)) {
        typingState.set(element, {
          lastValue: element.value || element.textContent || '',
          timeout: null
        });
      }
      
      const state = typingState.get(element);
      
      // Clear previous timeout
      if (state.timeout) {
        clearTimeout(state.timeout);
      }
      
      // Wait for typing to finish (500ms after last keystroke)
      // Wrap in IIFE to capture current state
      state.timeout = setTimeout((function(validFlag) {
        return function() {
          // Use the captured flag value, don't check Chrome APIs
          if (!validFlag) return;
          
          try {
            // Double-check flag (still no Chrome API access)
            if (!extensionContextValid) return;
            
            try {
              const currentValue = element.value || element.textContent || '';
              const typedText = currentValue.substring(state.lastValue.length);
              
              if (typedText.length > 0) {
                const step = createStep('type', element);
                if (step) {
                  step.actionLabel = `Type: "${typedText}"`;
                  step.element.typedText = typedText;
                  step.element.currentValue = currentValue.substring(0, 200);
                  // This is the only place that might access Chrome APIs
                  sendStepToBackground(step);
                }
                
                // Update last value
                state.lastValue = currentValue;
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
      })(extensionContextValid), 500);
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
  // Fastest path - check cached flag first, no Chrome API access
  // DO NOT call isExtensionContextValid() here - it accesses Chrome APIs and can throw
  if (!recordingEnabled || !extensionContextValid) return;
  
  try {
    const element = event.target;
    
    // Only record for input, textarea, and select elements
    if (element.tagName === 'INPUT' || 
        element.tagName === 'TEXTAREA' || 
        element.tagName === 'SELECT') {
      
      // Debounce input events to avoid too many steps
      if (event.type === 'input') {
        clearTimeout(element._inputTimeout);
        // Wrap the entire callback to prevent any errors from escaping
        element._inputTimeout = setTimeout((function(validFlag) {
          return function() {
            // Use captured flag value, don't check Chrome APIs
            if (!validFlag) return;
            
            try {
              // Double-check flag (still no Chrome API access)
              if (!extensionContextValid) return;
              
              try {
                const step = createStep('form_change', element);
                if (step) {
                  sendStepToBackground(step);
                }
              } catch (error) {
                // Mark context as invalid if we get extension errors
                if (error && error.message && error.message.includes('Extension context invalidated')) {
                  extensionContextValid = false;
                }
                // Don't rethrow - silently fail
              }
            } catch (error) {
              // Outer catch to prevent any uncaught errors
              if (error && error.message && error.message.includes('Extension context invalidated')) {
                extensionContextValid = false;
              }
            }
          };
        })(extensionContextValid), 500); // Wait 500ms after last input
      } else {
        // For 'change' events, record immediately
        if (!extensionContextValid) return;
        
        try {
          if (!isExtensionContextValid()) {
            extensionContextValid = false;
            return;
          }
          
          const step = createStep('form_change', element);
          if (step) {
            sendStepToBackground(step);
          }
        } catch (error) {
          // Mark context as invalid if we get extension errors
          if (error && error.message && error.message.includes('Extension context invalidated')) {
            extensionContextValid = false;
          }
          // Don't rethrow - silently fail
        }
      }
    }
  } catch (error) {
    // Mark context as invalid if we get extension errors
    if (error.message && error.message.includes('Extension context invalidated')) {
      extensionContextValid = false;
    }
  }
}

// Handle keyboard events (especially Enter key)
function handleKeyDown(event) {
  // Fastest path - check cached flag first, no Chrome API access
  // DO NOT call isExtensionContextValid() here - it accesses Chrome APIs and can throw
  if (!recordingEnabled || !extensionContextValid) return;
  
  try {
    // Record Enter key presses (after a short delay to capture the result)
    if (event.key === 'Enter' || event.keyCode === 13) {
      const element = event.target;
      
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
          
          // Trigger typing action immediately
          try {
            if (extensionContextValid) {
              const currentValue = element.value || element.textContent || '';
              const typedText = currentValue.substring(state.lastValue.length);
              
              if (typedText.length > 0) {
                const step = createStep('type', element);
                if (step) {
                  step.actionLabel = `Type: "${typedText}"`;
                  step.element.typedText = typedText;
                  step.element.currentValue = currentValue.substring(0, 200);
                  sendStepToBackground(step);
                }
                
                // Update last value
                state.lastValue = currentValue;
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
    const element = event.target;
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
    const element = event.target;
    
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
  // Try aria-label first
  if (element.getAttribute('aria-label')) {
    return element.getAttribute('aria-label').trim();
  }
  
  // Try title attribute
  if (element.title) {
    return element.title.trim();
  }
  
  // For buttons, get text content
  if (element.tagName === 'BUTTON' || element.type === 'button' || element.type === 'submit') {
    const text = element.textContent?.trim();
    if (text) return text.substring(0, 100);
    if (element.value) return element.value.substring(0, 100);
  }
  
  // For links, get text or href
  if (element.tagName === 'A') {
    const text = element.textContent?.trim();
    if (text) return text.substring(0, 100);
    if (element.href) return element.href;
  }
  
  // For inputs, get placeholder or value
  if (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA') {
    if (element.placeholder) return element.placeholder.trim();
    if (element.value) return element.value.trim().substring(0, 100);
  }
  
  // For images, get alt text
  if (element.tagName === 'IMG' && element.alt) {
    return element.alt.trim();
  }
  
  // Try text content
  const text = element.textContent?.trim();
  if (text && text.length > 0 && text.length < 200) {
    return text.substring(0, 100);
  }
  
  // Fallback to tag name
  return element.tagName.toLowerCase();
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
    const rect = element.getBoundingClientRect();
    const position = {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      left: Math.round(rect.left),
      top: Math.round(rect.top),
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
  // Fastest path - check cached flag first (no Chrome API access)
  if (!extensionContextValid) return;
  
  // Wrap everything in try-catch to prevent ANY error from escaping
  try {
    // Check if chrome exists at all (safest check)
    if (typeof chrome === 'undefined') {
      extensionContextValid = false;
      return;
    }
    
    // Check if chrome.runtime exists
    if (typeof chrome.runtime === 'undefined') {
      extensionContextValid = false;
      return;
    }
    
    // Try to access chrome.runtime.id - this will throw if context is invalidated
    // We MUST catch this synchronously
    let runtimeId;
    try {
      runtimeId = chrome.runtime.id;
      if (typeof runtimeId === 'undefined' || runtimeId === null) {
        extensionContextValid = false;
        return;
      }
    } catch (e) {
      // Context is invalidated - mark flag and return silently
      extensionContextValid = false;
      return;
    }
    
    // Now try to send message - wrap in try-catch
    try {
      const messagePromise = chrome.runtime.sendMessage({
        type: 'STEP_RECORDED',
        step
      });
      
      // Handle promise rejection safely
      if (messagePromise && typeof messagePromise.catch === 'function') {
        messagePromise.catch((error) => {
          if (error && error.message && error.message.includes('Extension context invalidated')) {
            extensionContextValid = false;
          }
        });
      }
    } catch (e) {
      // If sendMessage itself throws synchronously, catch it here
      if (e && e.message && e.message.includes('Extension context invalidated')) {
        extensionContextValid = false;
      }
      // Return silently - don't throw
      return;
    }
  } catch (e) {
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
  // Remove any existing overlay
  removeHighlightOverlay();
  
  if (!position || position.left === undefined) {
    return;
  }
  
  // Create overlay element
  const overlay = document.createElement('div');
  overlay.id = 'recorder-highlight-overlay';
  overlay.style.cssText = `
    position: fixed;
    left: ${position.left}px;
    top: ${position.top}px;
    width: ${position.width || 50}px;
    height: ${position.height || 50}px;
    border: 4px solid #FF0000;
    border-radius: 4px;
    pointer-events: none;
    z-index: 999999;
    box-shadow: 0 0 0 2px rgba(255, 0, 0, 0.3);
  `;
  
  // Create circle at center
  const circle = document.createElement('div');
  circle.style.cssText = `
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: ${Math.max(position.width || 50, position.height || 50) + 20}px;
    height: ${Math.max(position.width || 50, position.height || 50) + 20}px;
    border: 4px solid #FF0000;
    border-radius: 50%;
    pointer-events: none;
  `;
  
  // Create center dot
  const dot = document.createElement('div');
  dot.style.cssText = `
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: 10px;
    height: 10px;
    background: #FF0000;
    border-radius: 50%;
    pointer-events: none;
  `;
  
  overlay.appendChild(circle);
  overlay.appendChild(dot);
  document.body.appendChild(overlay);
}

// Remove highlight overlay
function removeHighlightOverlay() {
  const overlay = document.getElementById('recorder-highlight-overlay');
  if (overlay) {
    overlay.remove();
  }
}

