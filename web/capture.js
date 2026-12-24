import { api, drawIcons, escape, get, icon, modal, showError, shortId, state } from './client.js';

const cameraHelp = {
  NotAllowedError: 'Camera permission is blocked. Allow camera access for this site, then try again.',
  NotFoundError: 'No camera was found. Open FloodSense on a device with a camera.',
  NotReadableError: 'The camera is unavailable. Close other apps using it and try again.',
};
const gpsHelp = {
  1: 'Location permission is blocked. Allow location access for this site, then retry.',
  2: 'Your location could not be determined. Move to an open area and retry.',
  3: 'Location lookup timed out. Try again.',
};

function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Location requires HTTPS or localhost and a device with geolocation.'));
    navigator.geolocation.getCurrentPosition(resolve, error => reject(new Error(gpsHelp[error.code] || 'Could not get your location.')), {
      enableHighAccuracy: true, timeout: 18_000, maximumAge: 0,
    });
  });
}

export function captureReport({ incident, onSuccess } = {}) {
  const afterRepair = Boolean(incident);
  let stream;
  let photo;
  let url;
  let requestId;
  let captureTime;
  let position;
  let stopped = false;
  let upload;
  let busy = false;
  const stopStream = () => { stream?.getTracks().forEach(track => track.stop()); stream = null; };
  const destroy = () => {
    stopped = true;
    stopStream();
    if (url) URL.revokeObjectURL(url);
    upload?.abort();
  };

  const dialog = modal(afterRepair ? 'Submit after-repair photo' : 'Report flooding', `
    <p class="modal-intro">${afterRepair ? `Capture the road at ${escape(incident.road_name || 'the incident location')} after your team’s work.` :
      'Capture the road, then share your location with the report.'}</p>
    <div class="camera-frame" data-camera>
      <video autoplay playsinline muted hidden aria-label="Camera preview"></video>
      <img alt="Photo to submit" hidden>
      <div class="camera-placeholder">${icon('camera')}<span>Use your device camera</span></div>
    </div>
    <div class="camera-controls">
      <button class="button secondary" type="button" data-camera-start>${icon('camera')} Enable camera</button>
      <button class="button primary" type="button" data-shutter hidden>${icon('aperture')} Capture photo</button>
      <button class="button secondary" type="button" data-retake hidden>${icon('rotate-ccw')} Retake photo</button>
    </div>
    <form class="form" data-capture-form hidden>
      ${afterRepair ? '<label>Work note <span class="optional">Optional</span><textarea name="work_note" maxlength="450" rows="2" placeholder="Describe the work completed"></textarea></label>' : `
        <div class="form-row"><label>Road name <span class="optional">If known</span><input name="road_name" maxlength="100" placeholder="e.g. University Road"></label>
        <label>Area <span class="optional">Optional</span><input name="area" maxlength="70" placeholder="e.g. Gulshan-e-Iqbal"></label></div>
        <label>Direction <span class="optional">Optional</span><select name="road_direction"><option value="">Unknown</option>
          <option value="northbound">Northbound</option><option value="southbound">Southbound</option>
          <option value="eastbound">Eastbound</option><option value="westbound">Westbound</option></select></label>
        <p class="field-note">Use the same road name and direction as other reports about this location, when you know them.</p>`}
      <div class="location-row"><button class="button secondary" type="button" data-locate>${icon('map-pin')} Get current location</button>
        <p class="field-note" data-location aria-live="polite">Location is collected for this submission.</p></div>
      ${afterRepair ? '' : '<p class="field-note">An accepted photo may appear on the public map. Keep faces and license plates out of the frame.</p>'}
      <progress data-upload max="1" value="0" hidden aria-label="Photo upload progress"></progress>
      <p class="field-note" data-upload-status aria-live="polite" hidden></p>
      <button type="submit" class="button primary wide" data-submit disabled>${icon('upload')} ${afterRepair ? 'Submit for verification' : 'Submit report'}</button>
    </form>
    <p class="error" data-error role="alert" hidden></p>`, destroy);
  const find = selector => dialog.querySelector(selector);
  const video = find('video');
  const preview = find('img');
  const placeholder = find('.camera-placeholder');
  const enable = find('[data-camera-start]');
  const shutter = find('[data-shutter]');
  const retake = find('[data-retake]');
  const locateButton = find('[data-locate]');
  const submit = find('[data-submit]');
  const form = find('[data-capture-form]');
  const error = find('[data-error]');
  const uploadStatus = find('[data-upload-status]');

  async function start() {
    showError(error, '');
    enable.disabled = true;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or localhost.');
      const deviceStream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 }, height: { ideal: 1200 } } });
      if (stopped) {
        deviceStream.getTracks().forEach(track => track.stop());
        return;
      }
      stream = deviceStream;
      video.srcObject = stream;
      video.hidden = false;
      placeholder.hidden = true;
      await video.play();
      if (stopped) return;
      enable.hidden = true;
      shutter.hidden = false;
      shutter.focus();
    } catch (problem) {
      stopStream();
      video.hidden = true;
      placeholder.hidden = false;
      if (!stopped) showError(error, cameraHelp[problem.name] || problem.message);
    } finally {
      enable.disabled = false;
    }
  }

  enable.addEventListener('click', start);
  shutter.addEventListener('click', () => {
    if (!video.videoWidth || busy) return;
    busy = true;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => {
      busy = false;
      if (stopped) return;
      if (!blob) return showError(error, 'The camera image could not be captured. Try again.');
      photo = blob;
      requestId = crypto.randomUUID();
      captureTime = new Date().toISOString();
      url = URL.createObjectURL(blob);
      preview.src = url;
      preview.hidden = false;
      form.hidden = false;
      retake.hidden = false;
      shutter.hidden = true;
      video.hidden = true;
      stopStream();
      locateButton.focus();
    }, 'image/jpeg', 0.92);
  });
  retake.addEventListener('click', () => {
    if (busy) return;
    URL.revokeObjectURL(url);
    url = null;
    photo = null;
    position = null;
    preview.hidden = true;
    preview.removeAttribute('src');
    retake.hidden = true;
    form.hidden = true;
    submit.disabled = true;
    find('[data-location]').textContent = 'Location is collected for this submission.';
    placeholder.hidden = false;
    enable.hidden = false;
    start();
  });
  locateButton.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    showError(error, '');
    locateButton.disabled = true;
    retake.disabled = true;
    submit.disabled = true;
    find('[data-location]').textContent = 'Finding your location…';
    try {
      position = await locate();
      if (stopped) return;
      const metres = Math.round(position.coords.accuracy);
      const threshold = state.config.gps_accuracy_limit;
      find('[data-location]').textContent = metres > threshold
        ? `Low accuracy (±${metres} m). Try again or submit for review.` : `Location captured (±${metres} m).`;
      locateButton.innerHTML = `${icon('refresh-cw')} Retry location`;
      drawIcons();
    } catch (problem) {
      position = null;
      find('[data-location]').textContent = 'Location is required to submit.';
      if (!stopped) showError(error, problem.message);
    } finally {
      busy = false;
      locateButton.disabled = false;
      retake.disabled = false;
      submit.disabled = !position;
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !photo || !position) return;
    busy = true;
    const body = new FormData(form);
    body.set('photo', photo, 'road-photo.jpg');
    body.set('latitude', position.coords.latitude);
    body.set('longitude', position.coords.longitude);
    body.set('gps_accuracy_m', position.coords.accuracy);
    body.set('request_id', requestId);
    body.set('client_capture_time', captureTime);
    const progress = find('[data-upload]');
    progress.hidden = false;
    progress.value = 0;
    uploadStatus.hidden = false;
    uploadStatus.textContent = 'Uploading photo…';
    showError(error, '');
    const controls = [...form.elements, retake];
    controls.forEach(element => { element.disabled = true; });
    upload = new AbortController();
    try {
      const path = afterRepair ? `/api/incidents/${incident.id}/resolution-submissions` : '/api/reports';
      const result = await api(path, { method: 'POST', body, signal: upload.signal, progress: ratio => {
        progress.value = ratio;
        uploadStatus.textContent = ratio >= 1 ? 'Saving evidence…' : `Uploading photo… ${Math.round(ratio * 100)}%`;
      } });
      if (stopped) return;
      modal(afterRepair ? 'Evidence submitted' : 'Report received', `
        <p class="modal-intro">${afterRepair ? 'Your incident is awaiting verification.' : `Report #${shortId(result.id)} was saved. Check My reports for its review and grouping status.`}</p>
        <button type="button" class="button primary wide" data-complete>${afterRepair ? 'Back to assignment' : 'View my reports'}</button>`)
        .querySelector('[data-complete]').addEventListener('click', () => {
          get('#modal').close();
          onSuccess?.(result);
        });
    } catch (problem) {
      if (problem.name !== 'AbortError') {
        showError(error, problem.message);
        uploadStatus.textContent = 'Photo and location are ready to retry.';
      }
    } finally {
      busy = false;
      controls.forEach(element => { element.disabled = false; });
      if (!stopped) submit.innerHTML = `${icon('upload')} Retry upload`;
      drawIcons();
    }
  });
}
