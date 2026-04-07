let config = null;
let mediaRecorder = null;
let bgWs = null;
let finalTranscript = "";

const statusEl = document.getElementById('mic-status');
const previewEl = document.getElementById('transcript-preview');
const balanceEl = document.getElementById('dg-balance');

async function init() {
  config = await window.electronAPI.getConfig();
  fetchDeepgramBalance();
  
  // Pre-request microphone access
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // We keep the stream ready to use
    setupListeners(stream);
  } catch (err) {
    console.error("Microphone access denied or error:", err);
    previewEl.textContent = "Mic error: " + err.message;
  }
}

function fetchDeepgramBalance() {
  if (!config.deepgram.apiKey || config.deepgram.apiKey.includes('YOUR_')) {
    balanceEl.innerText = "API key missing";
    return;
  }
  if (!config.deepgram.projectId || config.deepgram.projectId.includes('YOUR_')) {
    balanceEl.innerText = "Project ID missing";
    return;
  }

  fetch(`https://api.deepgram.com/v1/projects/${config.deepgram.projectId}/balances`, {
    headers: {
      "Authorization": `Token ${config.deepgram.apiKey}`
    }
  })
  .then(res => res.json())
  .then(data => {
    if (data.balances && data.balances.length > 0) {
      const b = data.balances[0];
      balanceEl.innerText = `$${b.amount} USD`;
    } else {
      balanceEl.innerText = "No balance found";
    }
  })
  .catch(err => {
    console.error("Check balance err", err);
    balanceEl.innerText = "Error fetching balance";
  });
}

function setupListeners(stream) {
  window.electronAPI.onStartRecord(() => {
    startRecording(stream);
  });

  window.electronAPI.onStopRecord(() => {
    stopRecording();
  });
}

function startRecording(stream) {
  statusEl.textContent = "Listening...";
  statusEl.className = "status listening";
  finalTranscript = "";
  previewEl.textContent = "Recording...";

  // Open Deepgram WebSocket
  const url = `wss://api.deepgram.com/v1/listen?punctuate=true&model=${config.deepgram.model}&language=${config.deepgram.language}`;
  bgWs = new WebSocket(url, ['token', config.deepgram.apiKey]);

  bgWs.onopen = () => {
    mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
    mediaRecorder.addEventListener('dataavailable', event => {
      if (event.data.size > 0 && bgWs.readyState === WebSocket.OPEN) {
        bgWs.send(event.data);
      }
    });
    // Send data every 250ms
    mediaRecorder.start(250);
  };

  bgWs.onmessage = (message) => {
    const received = JSON.parse(message.data);
    if (received.channel && received.channel.alternatives && received.channel.alternatives.length > 0) {
      const transcript = received.channel.alternatives[0].transcript;
      if (transcript && received.is_final) {
        finalTranscript += transcript + " ";
        previewEl.textContent = finalTranscript;
      }
    }
  };

  bgWs.onerror = (e) => {
    console.error("Deepgram WS Error", e);
  };
}

async function stopRecording() {
  statusEl.textContent = "Idle";
  statusEl.className = "status idle";
  
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }

  if (bgWs) {
    // Send empty byte string to finalize
    if (bgWs.readyState === WebSocket.OPEN) {
      bgWs.send(new Uint8Array(0));
    }
    
    // Wait slightly to receive final response before closing fully, 
    // though Deepgram will close automatically.
  }

  setTimeout(async () => {
    if (bgWs) {
      bgWs.close();
      bgWs = null;
    }
    
    // Clean up transcript
    let rawText = finalTranscript.trim();
    if (rawText.length > 0) {
      previewEl.textContent = "Processing: " + rawText;
      let injectTxt = rawText;

      // Apply Groq if enabled
      if (config.groq.enabled && config.groq.apiKey && !config.groq.apiKey.includes('YOUR_')) {
         injectTxt = await processWithGroq(rawText);
      }
      
      // Inject text
      window.electronAPI.injectText(injectTxt + " ");
      previewEl.textContent = `Injected: ${injectTxt}`;
    } else {
      previewEl.textContent = "No speech detected.";
    }
  }, 1000);
}

async function processWithGroq(text) {
  try {
    const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.groq.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: config.groq.model,
        messages: [
          { role: "system", content: "You are a helpful assistant. Fix spelling and grammar of the user's input, returning ONLY the corrected text. Do NOT wrap it in quotes. If it's code-mixed (like Hinglish), translate to standard English or keep it natural based on the text." },
          { role: "user", content: text }
        ],
        temperature: 0.3
      })
    });
    const data = await resp.json();
    if (data.error) {
      console.error("Groq API error:", data.error);
      return text;
    }
    if (data.choices && data.choices.length > 0) {
      return data.choices[0].message.content.trim();
    }
    return text;
  } catch (e) {
    console.error("Groq error", e);
    return text; // fallback to raw
  }
}

init();
