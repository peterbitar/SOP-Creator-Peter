// Popup UI logic for Documentation Recorder
// Handles recording toggle, step display, editing, and export

let steps = [];
let recordingEnabled = false;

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
    }
  });
});

// Set up event listeners
function setupEventListeners() {
  document.getElementById('toggleRecording').addEventListener('click', toggleRecording);
  document.getElementById('clearSteps').addEventListener('click', clearSteps);
  document.getElementById('exportPDF').addEventListener('click', exportPDF);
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
  renderSteps();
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
  
  stepsList.innerHTML = steps.map((step, index) => {
    const timestamp = new Date(step.timestamp).toLocaleString();
    let actionType = step.actionType.replace(/_/g, ' ');
    
    // Add action label if available (clicked text or typed text)
    if (step.actionLabel) {
      actionType += ` - ${step.actionLabel}`;
    } else if (step.element.clickedText) {
      actionType += ` - "${step.element.clickedText}"`;
    } else if (step.element.typedText) {
      actionType += ` - Type: "${step.element.typedText}"`;
    }
    
    const element = step.element;
    
    // Build element description
    let elementDesc = element.tagName;
    if (element.id) elementDesc += ` #${element.id}`;
    if (element.name) elementDesc += ` [name="${element.name}"]`;
    if (element.text && element.text.length > 0) {
      elementDesc += ` - "${element.text.substring(0, 50)}"`;
    }
    
    return `
      <div class="step-item" data-index="${index}">
        <div class="step-header">
          <span class="step-action">${actionType}</span>
          <span class="step-timestamp">${timestamp}</span>
        </div>
        <div class="step-details">${elementDesc}</div>
        <div class="step-url">${step.url}</div>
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
}

// Save note for a step
async function saveStepNote(index, note) {
  if (index >= 0 && index < steps.length) {
    steps[index].note = note;
    await chrome.storage.local.set({ steps });
  }
}

// Clear all steps
async function clearSteps() {
  if (confirm('Are you sure you want to clear all recorded steps?')) {
    steps = [];
    await chrome.storage.local.set({ steps: [] });
    renderSteps();
  }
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
    let actionType = step.actionType.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    
    // Add action label if available
    if (step.actionLabel) {
      actionType += ` - ${step.actionLabel}`;
    } else if (step.element.clickedText) {
      actionType += ` - "${step.element.clickedText}"`;
    } else if (step.element.typedText) {
      actionType += ` - Type: "${step.element.typedText}"`;
    }
    
    const element = step.element;
    
    // Check if we need a new page
    checkNewPage(50);
    
    // Step header
    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    const stepTitle = `Step ${stepNum}: ${actionType}`;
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
    
    // Element details
    yPosition += 2;
    doc.setFont(undefined, 'bold');
    doc.text('Element Details:', margin, yPosition);
    yPosition += 5;
    doc.setFont(undefined, 'normal');
    
    const details = [];
    details.push(`Tag: ${element.tagName}`);
    if (element.id) details.push(`ID: ${element.id}`);
    if (element.name) details.push(`Name: ${element.name}`);
    if (element.type) details.push(`Type: ${element.type}`);
    if (element.selector) details.push(`Selector: ${element.selector}`);
    if (element.value) details.push(`Value: ${element.value}`);
    if (element.text) details.push(`Text: ${element.text}`);
    if (element.position) details.push(`Position: (${element.position.x}, ${element.position.y})`);
    if (element.clickedText) details.push(`Clicked: "${element.clickedText}"`);
    if (element.typedText) details.push(`Typed: "${element.typedText}"`);
    if (element.currentValue) details.push(`Current Value: ${element.currentValue}`);
    if (element.copiedText) details.push(`Copied: ${element.copiedText}`);
    if (element.pastedValue) details.push(`Pasted: ${element.pastedValue}`);
    if (element.pastedText) details.push(`Pasted: ${element.pastedText}`);
    
    details.forEach(detail => {
      checkNewPage(5);
      doc.text(detail, margin + 5, yPosition);
      yPosition += 5;
    });
    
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

