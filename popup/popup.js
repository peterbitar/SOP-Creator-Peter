// Popup UI logic for Documentation Recorder
// Handles recording toggle, step display, editing, and export

let steps = [];
let recordingEnabled = false;

// Format action type into user-friendly action verb
function formatActionType(actionType, actionLabel) {
  const actionMap = {
    'click': 'Clicked',
    'type': 'Typed',
    'form_change': 'Changed field',
    'key_press_enter': 'Pressed Enter',
    'keyboard_shortcut': actionLabel ? `Pressed ${actionLabel}` : 'Used shortcut',
    'copy': 'Copied',
    'paste': 'Pasted'
  };
  
  // Get base action verb
  let formatted = actionMap[actionType] || actionType.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
  
  // Add context if available
  if (actionLabel && actionType !== 'keyboard_shortcut') {
    // For typing, extract just the text from "Type: 'text'"
    if (actionType === 'type' && actionLabel.startsWith('Type: "')) {
      const text = actionLabel.replace(/^Type: "/, '').replace(/"$/, '');
      formatted += ` "${text}"`;
    } else {
      formatted += ` "${actionLabel}"`;
    }
  }
  
  return formatted;
}

// Initialize popup
document.addEventListener('DOMContentLoaded', () => {
  loadRecordingState();
  loadSteps();
  setupEventListeners();
  
  // Listen for new steps from background
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'NEW_STEP_ADDED') {
      steps.push(message.step);
      renderSteps();
      updateSaveButtonState();
    }
  });
});

// Set up event listeners
function setupEventListeners() {
  document.getElementById('toggleRecording').addEventListener('click', toggleRecording);
  document.getElementById('clearSteps').addEventListener('click', clearSteps);
  document.getElementById('exportPDF').addEventListener('click', exportPDF);
  document.getElementById('saveRecording').addEventListener('click', openSaveModal);
  document.getElementById('confirmSave').addEventListener('click', saveRecording);
  document.getElementById('cancelSave').addEventListener('click', closeSaveModal);
  document.getElementById('closeSaveModal').addEventListener('click', closeSaveModal);
  
  // Allow Enter key to save in modal
  const nameInput = document.getElementById('recordingName');
  const categoryInput = document.getElementById('recordingCategory');
  if (nameInput) {
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        saveRecording();
      }
    });
  }
  if (categoryInput) {
    categoryInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        saveRecording();
      }
    });
  }
  
  // Tab switching
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  
  // Search recordings
  const searchInput = document.getElementById('searchRecordings');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => filterRecordings(e.target.value));
  }
  
  // Load saved recordings on tab switch
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.tab === 'saved') {
        loadSavedRecordings();
      }
    });
  });
}

// Load recording state from storage
async function loadRecordingState() {
  const { recordingEnabled: enabled } = await chrome.storage.local.get(['recordingEnabled']);
  recordingEnabled = enabled || false;
  updateRecordingUI();
}

// Toggle recording on/off
async function toggleRecording() {
  recordingEnabled = !recordingEnabled;
  
  // Save to storage
  await chrome.storage.local.set({ recordingEnabled });
  
  // Notify content scripts
  const tabs = await chrome.tabs.query({});
  tabs.forEach(tab => {
    chrome.tabs.sendMessage(tab.id, {
      type: 'RECORDING_STATE_CHANGED',
      enabled: recordingEnabled
    }).catch(() => {
      // Tab might not have content script loaded, ignore
    });
  });
  
  updateRecordingUI();
}

// Update recording UI
function updateRecordingUI() {
  const button = document.getElementById('toggleRecording');
  const status = document.getElementById('recordingStatus');
  
  if (recordingEnabled) {
    button.classList.add('recording');
    status.textContent = 'Stop Recording';
  } else {
    button.classList.remove('recording');
    status.textContent = 'Start Recording';
  }
}

// Load steps from storage
async function loadSteps() {
  const { steps: storedSteps = [] } = await chrome.storage.local.get(['steps']);
  steps = storedSteps;
  // Clear any editing flags when loading
  steps.forEach(step => {
    if (step._editing) {
      delete step._editing;
    }
  });
  renderSteps();
  updateSaveButtonState();
}

// Update save button state based on steps
function updateSaveButtonState() {
  const saveBtn = document.getElementById('saveRecording');
  if (saveBtn) {
    saveBtn.disabled = steps.length === 0;
  }
}

// Render steps list
function renderSteps() {
  const stepsList = document.getElementById('stepsList');
  const exportButton = document.getElementById('exportPDF');
  
  if (steps.length === 0) {
    stepsList.innerHTML = '<p class="empty-state">No steps recorded yet. Start recording to capture interactions.</p>';
    exportButton.disabled = true;
    return;
  }
  
  exportButton.disabled = false;
  updateSaveButtonState();
  
  stepsList.innerHTML = steps.map((step, index) => {
    const timestamp = new Date(step.timestamp).toLocaleString();
    
    // Format action type with user-friendly verbs
    let actionText = formatActionType(step.actionType, step.actionLabel);
    
    // Add additional context if not already included
    if (!step.actionLabel) {
      if (step.element.clickedText) {
        actionText += ` "${step.element.clickedText}"`;
      } else if (step.element.typedText) {
        actionText += ` "${step.element.typedText}"`;
      }
    }
    
    const isEditing = step._editing || false;
    
    return `
      <div class="step-item" data-index="${index}">
        <div class="step-header">
          <div class="step-header-left">
            <span class="step-number">${index + 1}</span>
            ${isEditing ? `
              <input type="text" class="step-action-edit" value="${actionText}" data-index="${index}" placeholder="Action description">
            ` : `
              <span class="step-action">${actionText}</span>
            `}
          </div>
          <div class="step-header-right">
            <span class="step-timestamp">${timestamp}</span>
            <div class="step-actions">
              ${isEditing ? `
                <button class="btn-icon" data-action="save" data-index="${index}" title="Save">✓</button>
                <button class="btn-icon" data-action="cancel" data-index="${index}" title="Cancel">✕</button>
              ` : `
                <button class="btn-icon" data-action="edit" data-index="${index}" title="Edit">✏️</button>
                <button class="btn-icon" data-action="delete" data-index="${index}" title="Delete">🗑️</button>
                <button class="btn-icon" data-action="resume" data-index="${index}" title="Resume from here">▶️</button>
              `}
            </div>
          </div>
        </div>
        <div class="step-url">${step.url}</div>
        ${step.screenshot ? `
          <div class="step-screenshot">
            <img src="${step.screenshot}" alt="Screenshot for step ${index + 1}" class="screenshot-preview">
          </div>
        ` : `
          <div class="step-screenshot no-screenshot">
            <span class="no-screenshot-text">No screenshot available</span>
          </div>
        `}
        <div class="step-note">
          <textarea 
            placeholder="Add a note or description for this step..."
            data-index="${index}"
          >${step.note || ''}</textarea>
        </div>
      </div>
    `;
  }).join('');
  
  // Add event listeners for note editing
  stepsList.querySelectorAll('textarea').forEach(textarea => {
    textarea.addEventListener('blur', (e) => {
      const index = parseInt(e.target.dataset.index);
      saveStepNote(index, e.target.value);
    });
  });
  
  // Add event listeners for step actions (edit, delete, resume)
  stepsList.querySelectorAll('[data-action]').forEach(button => {
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = button.dataset.action;
      const index = parseInt(button.dataset.index);
      
      if (action === 'edit') {
        editStep(index);
      } else if (action === 'save') {
        saveStepEdit(index);
      } else if (action === 'cancel') {
        cancelStepEdit(index);
      } else if (action === 'delete') {
        deleteStep(index);
      } else if (action === 'resume') {
        resumeFromStep(index);
      }
    });
  });
  
  // Add keyboard shortcuts for editing (Enter to save, Escape to cancel)
  stepsList.querySelectorAll('.step-action-edit').forEach(input => {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const index = parseInt(input.dataset.index);
        saveStepEdit(index);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        const index = parseInt(input.dataset.index);
        cancelStepEdit(index);
      }
    });
  });
  
  // Add click handler for screenshot previews (to view full size)
  stepsList.querySelectorAll('.screenshot-preview').forEach(img => {
    img.addEventListener('click', (e) => {
      // Open screenshot in new window/tab for full view
      const imgSrc = e.target.src;
      if (imgSrc) {
        const newWindow = window.open('', '_blank');
        if (newWindow) {
          newWindow.document.write(`
            <html>
              <head><title>Screenshot Preview</title></head>
              <body style="margin:0;padding:20px;background:#f5f5f5;text-align:center;">
                <img src="${imgSrc}" style="max-width:100%;height:auto;border:1px solid #ddd;border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
                <p style="margin-top:10px;color:#666;font-family:sans-serif;">Click outside to close</p>
              </body>
            </html>
          `);
        }
      }
    });
  });
}

// Save note for a step
async function saveStepNote(index, note) {
  if (index >= 0 && index < steps.length) {
    steps[index].note = note;
    await chrome.storage.local.set({ steps });
  }
}

// Edit a step
function editStep(index) {
  if (index >= 0 && index < steps.length) {
    // Store the current display text before editing so we can restore it if cancelled
    if (!steps[index]._originalActionText) {
      // Calculate current display text
      let currentText = formatActionType(steps[index].actionType, steps[index].actionLabel);
      if (!steps[index].actionLabel && !steps[index].customActionLabel) {
        if (steps[index].element.clickedText) {
          currentText += ` "${steps[index].element.clickedText}"`;
        } else if (steps[index].element.typedText) {
          currentText += ` "${steps[index].element.typedText}"`;
        }
      }
      steps[index]._originalActionText = steps[index].customActionLabel || currentText;
    }
    steps[index]._editing = true;
    renderSteps();
    // Focus the input field
    const input = document.querySelector(`.step-action-edit[data-index="${index}"]`);
    if (input) {
      input.focus();
      input.select();
    }
  }
}

// Save step edit
async function saveStepEdit(index) {
  if (index >= 0 && index < steps.length) {
    const input = document.querySelector(`.step-action-edit[data-index="${index}"]`);
    if (input) {
      const editedText = input.value.trim();
      if (editedText) {
        // Store the edited text in a custom field so we preserve the original data
        steps[index].customActionLabel = editedText;
        // Also update actionLabel for backward compatibility
        steps[index].actionLabel = editedText;
      } else {
        // If empty, remove custom label to use default formatting
        delete steps[index].customActionLabel;
        delete steps[index].actionLabel;
      }
      delete steps[index]._editing;
      await chrome.storage.local.set({ steps });
      renderSteps();
    }
  }
}

// Cancel step edit
function cancelStepEdit(index) {
  if (index >= 0 && index < steps.length) {
    // Restore original text if it was stored
    if (steps[index]._originalActionText) {
      // Don't restore, just remove editing flag
      // The original text is already in customActionLabel or will be regenerated
    }
    delete steps[index]._editing;
    delete steps[index]._originalActionText;
    renderSteps();
  }
}

// Delete a step
async function deleteStep(index) {
  if (index >= 0 && index < steps.length) {
    if (confirm(`Delete step ${index + 1}?`)) {
      steps.splice(index, 1);
      await chrome.storage.local.set({ steps });
      renderSteps();
      updateSaveButtonState();
    }
  }
}

// Resume recording from a specific step (removes all steps after this one)
async function resumeFromStep(index) {
  if (index >= 0 && index < steps.length) {
    if (confirm(`Resume from step ${index + 1}? This will remove all steps after this one.`)) {
      steps = steps.slice(0, index + 1);
      await chrome.storage.local.set({ steps });
      renderSteps();
      updateSaveButtonState();
      
      // Optionally start recording automatically
      if (!recordingEnabled) {
        await toggleRecording();
      }
    }
  }
}

// Clear all steps
async function clearSteps() {
  if (confirm('Are you sure you want to clear all recorded steps?')) {
    steps = [];
    await chrome.storage.local.set({ steps: [] });
    renderSteps();
    updateSaveButtonState();
  }
}

// Tab switching
function switchTab(tabName) {
  // Update tab buttons
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  
  // Update tab content
  document.querySelectorAll('.tab-content').forEach(content => {
    content.classList.toggle('active', content.id === `${tabName}Tab`);
  });
  
  // Load saved recordings if switching to saved tab
  if (tabName === 'saved') {
    loadSavedRecordings();
  }
}

// Open save modal
function openSaveModal() {
  const modal = document.getElementById('saveModal');
  const nameInput = document.getElementById('recordingName');
  const categoryInput = document.getElementById('recordingCategory');
  
  // Generate default name based on current date/time
  const defaultName = `Recording ${new Date().toLocaleString()}`;
  nameInput.value = defaultName;
  categoryInput.value = '';
  
  modal.classList.add('active');
  nameInput.focus();
  nameInput.select();
}

// Close save modal
function closeSaveModal() {
  const modal = document.getElementById('saveModal');
  modal.classList.remove('active');
}

// Close modal when clicking outside
document.addEventListener('click', (e) => {
  const modal = document.getElementById('saveModal');
  if (modal && modal.classList.contains('active') && e.target === modal) {
    closeSaveModal();
  }
});

// Close modal on Escape key
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const modal = document.getElementById('saveModal');
    if (modal && modal.classList.contains('active')) {
      closeSaveModal();
    }
  }
});

// Save current recording
async function saveRecording() {
  const nameInput = document.getElementById('recordingName');
  const categoryInput = document.getElementById('recordingCategory');
  
  const name = nameInput.value.trim();
  const category = categoryInput.value.trim();
  
  if (!name) {
    alert('Please enter a recording name');
    return;
  }
  
  if (steps.length === 0) {
    alert('No steps to save');
    return;
  }
  
  try {
    // Get existing saved recordings
    const { savedRecordings = [] } = await chrome.storage.local.get(['savedRecordings']);
    
    // Create new recording object
    const newRecording = {
      id: Date.now().toString(),
      name: name,
      category: category || null,
      steps: JSON.parse(JSON.stringify(steps)), // Deep copy
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      stepCount: steps.length
    };
    
    // Add to saved recordings
    savedRecordings.push(newRecording);
    
    // Save to storage
    await chrome.storage.local.set({ savedRecordings });
    
    closeSaveModal();
    alert(`Recording "${name}" saved successfully!`);
    
    // Switch to saved tab to show the new recording
    switchTab('saved');
  } catch (error) {
    console.error('Error saving recording:', error);
    alert('Failed to save recording. Please try again.');
  }
}

// Load saved recordings
async function loadSavedRecordings() {
  try {
    const { savedRecordings = [] } = await chrome.storage.local.get(['savedRecordings']);
    const list = document.getElementById('savedRecordingsList');
    
    if (savedRecordings.length === 0) {
      list.innerHTML = '<p class="empty-state">No saved recordings yet.</p>';
      return;
    }
    
    // Sort by updated date (newest first)
    const sortedRecordings = [...savedRecordings].sort((a, b) => 
      new Date(b.updatedAt) - new Date(a.updatedAt)
    );
    
    list.innerHTML = sortedRecordings.map(recording => {
      const createdDate = new Date(recording.createdAt).toLocaleString();
      const updatedDate = new Date(recording.updatedAt).toLocaleString();
      
      return `
        <div class="saved-recording-item" data-id="${recording.id}">
          <div class="saved-recording-header">
            <div class="saved-recording-info">
              <div class="saved-recording-name">${escapeHtml(recording.name)}</div>
              <div class="saved-recording-meta">
                <span>Created: ${createdDate}</span>
                <span>Updated: ${updatedDate}</span>
                ${recording.category ? `<span class="saved-recording-category">${escapeHtml(recording.category)}</span>` : ''}
              </div>
            </div>
            <div class="saved-recording-actions">
              <button class="btn-icon" data-action="load" data-id="${recording.id}" title="Load to edit">📝</button>
              <button class="btn-icon" data-action="resume" data-id="${recording.id}" title="Resume from here">▶️</button>
              <button class="btn-icon" data-action="duplicate" data-id="${recording.id}" title="Duplicate">📋</button>
              <button class="btn-icon" data-action="delete" data-id="${recording.id}" title="Delete">🗑️</button>
            </div>
          </div>
          <div class="saved-recording-stats">
            ${recording.stepCount || recording.steps?.length || 0} steps
          </div>
        </div>
      `;
    }).join('');
    
    // Add event listeners for actions
    list.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const action = btn.dataset.action;
        const id = btn.dataset.id;
        
        if (action === 'load') {
          loadRecording(id);
        } else if (action === 'resume') {
          resumeFromRecording(id);
        } else if (action === 'duplicate') {
          duplicateRecording(id);
        } else if (action === 'delete') {
          deleteRecording(id);
        }
      });
    });
  } catch (error) {
    console.error('Error loading saved recordings:', error);
    document.getElementById('savedRecordingsList').innerHTML = 
      '<p class="empty-state">Error loading recordings.</p>';
  }
}

// Filter recordings by search term
function filterRecordings(searchTerm) {
  const items = document.querySelectorAll('.saved-recording-item');
  const term = searchTerm.toLowerCase().trim();
  
  items.forEach(item => {
    const name = item.querySelector('.saved-recording-name').textContent.toLowerCase();
    const category = item.querySelector('.saved-recording-category')?.textContent.toLowerCase() || '';
    const matches = !term || name.includes(term) || category.includes(term);
    item.style.display = matches ? 'block' : 'none';
  });
}

// Load a recording to edit
async function loadRecording(id) {
  try {
    const { savedRecordings = [] } = await chrome.storage.local.get(['savedRecordings']);
    const recording = savedRecordings.find(r => r.id === id);
    
    if (!recording) {
      alert('Recording not found');
      return;
    }
    
    if (confirm(`Load "${recording.name}"? This will replace your current steps.`)) {
      // Load steps from recording
      steps = JSON.parse(JSON.stringify(recording.steps || []));
      
      // Save to current steps storage
      await chrome.storage.local.set({ steps });
      
      // Switch to current tab
      switchTab('current');
      
      // Render steps
      renderSteps();
      
      alert(`Recording "${recording.name}" loaded successfully!`);
    }
  } catch (error) {
    console.error('Error loading recording:', error);
    alert('Failed to load recording. Please try again.');
  }
}

// Resume from a saved recording (load and continue from last step)
async function resumeFromRecording(id) {
  try {
    const { savedRecordings = [] } = await chrome.storage.local.get(['savedRecordings']);
    const recording = savedRecordings.find(r => r.id === id);
    
    if (!recording) {
      alert('Recording not found');
      return;
    }
    
    if (confirm(`Resume from "${recording.name}"? This will load the recording and start recording from the last step.`)) {
      // Load steps from recording
      steps = JSON.parse(JSON.stringify(recording.steps || []));
      
      // Save to current steps storage
      await chrome.storage.local.set({ steps });
      
      // Switch to current tab
      switchTab('current');
      
      // Render steps
      renderSteps();
      
      // Start recording if not already recording
      if (!recordingEnabled) {
        await toggleRecording();
      }
      
      alert(`Resuming from "${recording.name}". Recording is now active.`);
    }
  } catch (error) {
    console.error('Error resuming recording:', error);
    alert('Failed to resume recording. Please try again.');
  }
}

// Duplicate a recording
async function duplicateRecording(id) {
  try {
    const { savedRecordings = [] } = await chrome.storage.local.get(['savedRecordings']);
    const recording = savedRecordings.find(r => r.id === id);
    
    if (!recording) {
      alert('Recording not found');
      return;
    }
    
    const newName = prompt(`Enter a name for the duplicate of "${recording.name}":`, `${recording.name} (Copy)`);
    
    if (!newName || !newName.trim()) {
      return;
    }
    
    // Create duplicate
    const duplicate = {
      id: Date.now().toString(),
      name: newName.trim(),
      category: recording.category,
      steps: JSON.parse(JSON.stringify(recording.steps || [])),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      stepCount: recording.stepCount || recording.steps?.length || 0
    };
    
    savedRecordings.push(duplicate);
    await chrome.storage.local.set({ savedRecordings });
    
    // Reload list
    loadSavedRecordings();
    alert(`Recording duplicated as "${newName}"`);
  } catch (error) {
    console.error('Error duplicating recording:', error);
    alert('Failed to duplicate recording. Please try again.');
  }
}

// Delete a recording
async function deleteRecording(id) {
  try {
    const { savedRecordings = [] } = await chrome.storage.local.get(['savedRecordings']);
    const recording = savedRecordings.find(r => r.id === id);
    
    if (!recording) {
      alert('Recording not found');
      return;
    }
    
    if (confirm(`Delete "${recording.name}"? This action cannot be undone.`)) {
      const updated = savedRecordings.filter(r => r.id !== id);
      await chrome.storage.local.set({ savedRecordings: updated });
      
      // Reload list
      loadSavedRecordings();
    }
  } catch (error) {
    console.error('Error deleting recording:', error);
    alert('Failed to delete recording. Please try again.');
  }
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Export steps as PDF
async function exportPDF() {
  if (steps.length === 0) {
    alert('No steps to export');
    return;
  }
  
  // Use jsPDF (available as window.jspdf.jsPDF)
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });
  
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const maxWidth = pageWidth - (margin * 2);
  let yPosition = margin;
  
  // Helper function to add a new page if needed
  function checkNewPage(requiredHeight) {
    if (yPosition + requiredHeight > pageHeight - margin) {
      doc.addPage();
      yPosition = margin;
      return true;
    }
    return false;
  }
  
  // Title
  doc.setFontSize(20);
  doc.setFont(undefined, 'bold');
  doc.text('Documentation Record', margin, yPosition);
  yPosition += 10;
  
  // Metadata
  doc.setFontSize(10);
  doc.setFont(undefined, 'normal');
  doc.text(`Recorded on: ${new Date().toLocaleString()}`, margin, yPosition);
  yPosition += 5;
  doc.text(`Total Steps: ${steps.length}`, margin, yPosition);
  yPosition += 10;
  
  // Process each step
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
        const stepNum = i + 1;
        const timestamp = new Date(step.timestamp).toLocaleString();
        
        // Format action type with user-friendly verbs
        // If there's a custom edited label, use it directly
        let actionText;
        if (step.customActionLabel) {
          actionText = step.customActionLabel;
        } else {
          actionText = formatActionType(step.actionType, step.actionLabel);
          
          // Add additional context if not already included
          if (!step.actionLabel) {
            if (step.element.clickedText) {
              actionText += ` "${step.element.clickedText}"`;
            } else if (step.element.typedText) {
              actionText += ` "${step.element.typedText}"`;
            }
          }
        }
    
    const element = step.element;
    
    // Check if we need a new page
    checkNewPage(50);
    
    // Step header
    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    const stepTitle = `Step ${stepNum}: ${actionText}`;
    const titleLines = doc.splitTextToSize(stepTitle, maxWidth);
    titleLines.forEach(line => {
      checkNewPage(7);
      doc.text(line, margin, yPosition);
      yPosition += 7;
    });
    
    // Step details
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');
    doc.text(`Timestamp: ${timestamp}`, margin, yPosition);
    yPosition += 5;
    
    // URL (may need to wrap)
    const urlLines = doc.splitTextToSize(`URL: ${step.url}`, maxWidth);
    doc.text(urlLines, margin, yPosition);
    yPosition += urlLines.length * 5;
    
    // Note
    if (step.note) {
      yPosition += 2;
      checkNewPage(10);
      doc.setFont(undefined, 'bold');
      doc.text('Note:', margin, yPosition);
      yPosition += 5;
      doc.setFont(undefined, 'normal');
      const noteLines = doc.splitTextToSize(step.note, maxWidth - 5);
      noteLines.forEach(line => {
        checkNewPage(5);
        doc.text(line, margin + 5, yPosition);
        yPosition += 5;
      });
    }
    
    // Screenshot
    if (step.screenshot) {
      yPosition += 5;
      checkNewPage(60);
      
      try {
        // Convert data URL to image
        const img = new Image();
        img.src = step.screenshot;
        
        await new Promise((resolve) => {
          img.onload = () => {
            // Calculate dimensions to fit within page width
            const imgWidth = img.width;
            const imgHeight = img.height;
            const maxImgWidth = maxWidth;
            const maxImgHeight = 50; // Max height for screenshot in mm
            const ratio = Math.min(maxImgWidth / (imgWidth * 0.264583), maxImgHeight / (imgHeight * 0.264583));
            const displayWidth = imgWidth * 0.264583 * ratio;
            const displayHeight = imgHeight * 0.264583 * ratio;
            
            // Check if we need a new page for the image
            if (yPosition + displayHeight > pageHeight - margin) {
              doc.addPage();
              yPosition = margin;
            }
            
            doc.setFont(undefined, 'bold');
            doc.text('Screenshot:', margin, yPosition);
            yPosition += 5;
            
            doc.addImage(step.screenshot, 'PNG', margin, yPosition, displayWidth, displayHeight);
            yPosition += displayHeight + 5;
            resolve();
          };
          img.onerror = () => resolve(); // Skip image if it fails to load
        });
      } catch (error) {
        console.error('Error adding screenshot:', error);
      }
    }
    
    // Separator line
    yPosition += 3;
    checkNewPage(5);
    doc.setDrawColor(200, 200, 200);
    doc.line(margin, yPosition, pageWidth - margin, yPosition);
    yPosition += 5;
  }
  
  // Save PDF
  const filename = `documentation-${new Date().toISOString().split('T')[0]}.pdf`;
  doc.save(filename);
}

