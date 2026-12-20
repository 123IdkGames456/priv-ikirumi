/**
 * Ikirumi Google Drive API
 *
 * Deploy as a Google Apps Script Web App.
 * Execute as: Me
 * Access: Anyone (only if you accept that the public website can read these
 * two folders and upload files into them).
 *
 * Deletion is limited to files directly inside the configured folders
 * or their subfolders.
 */

const ALLOWED_FOLDER_IDS = [
  '1RZ_rKVUzsrdvlo59lzK0PuWpYv23Iy9K', // General Files
  '1fUuXP0RMqK35IM0cu8i1Yaa6IqrDjbKF'  // HTML apps
];

function doGet(e) {
  const p = (e && e.parameter) || {};
  const action = String(p.action || 'list');
  let result;

  try {
    if (action === 'list') {
      result = listFolder_(String(p.folder || ALLOWED_FOLDER_IDS[0]));
    } else if (action === 'getFile') {
      result = getFileData_(String(p.fileId || ''));
    } else if (action === 'createFolder') {
      result = createFolder_(String(p.folder || ''), String(p.name || ''));
    } else if (action === 'delete') {
      result = deleteFile_(String(p.folder || ''), String(p.fileId || ''));
    } else {
      result = { ok: false, error: 'Unknown action.' };
    }
  } catch (err) {
    result = { ok: false, error: String(err && err.message || err) };
  }

  return output_(result, p.callback);
}

function doPost(e) {
  try {
    const p = (e && e.parameter) || {};
    const folderId = String(p.folder || '');
    const filename = safeFilename_(String(p.filename || ''));
    const mimeType = String(p.mimeType || 'application/octet-stream');
    const base64 = String(p.file || '');

    requireAllowedFolderOrChild_(folderId);
    if (!filename) throw new Error('A filename is required.');
    if (!base64) throw new Error('No file data was received.');
    if (base64.length > 22 * 1024 * 1024) throw new Error('File is too large.');

    const bytes = Utilities.base64Decode(base64);
    const blob = Utilities.newBlob(bytes, mimeType, filename);
    const file = DriveApp.getFolderById(folderId).createFile(blob);

    return ContentService
      .createTextOutput(JSON.stringify({
        ok: true,
        file: fileInfo_(file)
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({
        ok: false,
        error: String(err && err.message || err)
      }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function listFolder_(folderId) {
  requireAllowedFolderOrChild_(folderId);
  const folder = DriveApp.getFolderById(folderId);
  const files = [];
  const folders = [];

  const fileIterator = folder.getFiles();
  while (fileIterator.hasNext()) files.push(fileInfo_(fileIterator.next()));

  const folderIterator = folder.getFolders();
  while (folderIterator.hasNext()) {
    const child = folderIterator.next();
    folders.push({
      id: child.getId(),
      name: child.getName()
    });
  }

  return {
    ok: true,
    files: files,
    folders: folders,
    path: [{ id: folder.getId(), name: folder.getName() }]
  };
}

function getFileData_(fileId) {
  if (!fileId) throw new Error('A file ID is required.');
  const file = DriveApp.getFileById(fileId);
  const parents = file.getParents();
  let allowed = false;
  while (parents.hasNext()) {
    const parentId = parents.next().getId();
    if (ALLOWED_FOLDER_IDS.indexOf(parentId) !== -1) { allowed = true; break; }
    try { requireAllowedFolderOrChild_(parentId); allowed = true; break; } catch (ignored) {}
  }
  if (!allowed) throw new Error('This file is outside the configured Ikirumi folders.');
  const mimeType = String(file.getMimeType() || '').toLowerCase();
  const size = file.getSize();
  if (size > 15 * 1024 * 1024) throw new Error('This file is too large to read through the web app (15 MB maximum).');
  const blob = file.getBlob();
  if (mimeType.startsWith('image/')) {
    return { ok:true, file:{ id:file.getId(), name:file.getName(), mimeType:mimeType, size:size, dataBase64:Utilities.base64Encode(blob.getBytes()) } };
  }
  const textFile = mimeType.startsWith('text/') || /^(application\\/(json|javascript|xml|x-javascript)|image\\/svg\\+xml)$/.test(mimeType);
  if (!textFile && !/\\.(html?|json|txt|js|css|xml)$/i.test(file.getName())) {
    throw new Error('Only images and text, HTML, JavaScript, CSS, XML, and JSON files can be opened here.');
  }
  if (size > 10 * 1024 * 1024) throw new Error('Text file is too large (10 MB maximum).');
  return { ok:true, file:{ id:file.getId(), name:file.getName(), mimeType:mimeType, content:blob.getDataAsString('UTF-8') } };
}

function deleteFile_(folderId, fileId) {
  if (!folderId) throw new Error('A folder ID is required.');
  if (!fileId) throw new Error('A file ID is required.');

  requireAllowedFolderOrChild_(folderId);

  const folder = DriveApp.getFolderById(folderId);
  const file = DriveApp.getFileById(fileId);
  const parents = file.getParents();
  let belongsToFolder = false;

  while (parents.hasNext()) {
    if (parents.next().getId() === folderId) {
      belongsToFolder = true;
      break;
    }
  }

  if (!belongsToFolder) {
    throw new Error('This file is not inside the selected folder.');
  }

  file.setTrashed(true);

  return {
    ok: true,
    deleted: true,
    fileId: fileId,
    name: file.getName()
  };
}

function createFolder_(parentId, name) {
  requireAllowedFolderOrChild_(parentId);
  name = String(name || '').trim();
  if (!name) throw new Error('A folder name is required.');
  if (name.length > 100) throw new Error('Folder name is too long.');

  const folder = DriveApp.getFolderById(parentId).createFolder(name);
  return {
    ok: true,
    folder: { id: folder.getId(), name: folder.getName() }
  };
}

function requireAllowedFolder_(folderId) {
  if (ALLOWED_FOLDER_IDS.indexOf(folderId) === -1) {
    throw new Error('This destination folder is not allowed.');
  }
}

function requireAllowedFolderOrChild_(folderId) {
  if (!folderId) throw new Error('A folder ID is required.');
  if (ALLOWED_FOLDER_IDS.indexOf(folderId) !== -1) return;
  const folder = DriveApp.getFolderById(folderId);
  if (folderIsAllowed_(folder, {})) return;
  throw new Error('This folder is outside the configured Ikirumi folders.');
}

function folderIsAllowed_(folder, seen) {
  const id = folder.getId();
  if (ALLOWED_FOLDER_IDS.indexOf(id) !== -1) return true;
  if (seen[id]) return false;
  seen[id] = true;
  const parents = folder.getParents();
  while (parents.hasNext()) {
    if (folderIsAllowed_(parents.next(), seen)) return true;
  }
  return false;
}

function fileInfo_(file) {
  return {
    id: file.getId(),
    name: file.getName(),
    mimeType: file.getMimeType(),
    size: file.getSize(),
    viewUrl: file.getUrl(),
    downloadUrl: 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(file.getId())
  };
}

function safeFilename_(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/[\r\n]/g, '')
    .trim()
    .slice(0, 180);
}

function output_(data, callback) {
  const json = JSON.stringify(data);
  if (callback && /^[A-Za-z_$][0-9A-Za-z_$\.]*$/.test(callback)) {
    return ContentService
      .createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}
