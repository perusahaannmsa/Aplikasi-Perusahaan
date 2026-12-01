/**
 * helper file for interacting with Google Drive and Google Sheets APIs
 * using the OAuth access token obtained from the user.
 */

const DRIVE_API_TIMEOUT_MS = 25000;
const folderLookupCache = new Map<string, { id: string; expiresAt: number }>();

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = DRIVE_API_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new Error("Koneksi ke Google Drive melebihi batas waktu (timeout). Silakan coba lagi.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function handleApiError(response: Response, actionName: string) {
  if (response.ok) return;

  const errText = await response.text();

  if (
    errText.includes("accessNotConfigured") ||
    errText.includes("has not been used in project") ||
    errText.includes("disabled")
  ) {
    throw new Error(
      `GOOGLE_DRIVE_API_DISABLED: Google Drive API atau Google Sheets API belum diaktifkan pada Google Cloud Project 158324818996.\n\n` +
      `Silakan buka URL berikut di browser Anda untuk mengaktifkan Google Drive API (cukup klik tombol 'ENABLE' sekali saja):\n` +
      `https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=158324818996`
    );
  }

  if (
    response.status === 401 ||
    errText.includes("401") ||
    errText.includes("UNAUTHENTICATED") ||
    errText.includes("Invalid Credentials") ||
    errText.includes("invalid_grant")
  ) {
    throw new Error("TOKEN_EXPIRED_401: Sesi Google Drive Anda telah kedaluwarsa. Aplikasi akan memperbarui login Anda secara otomatis.");
  }

  throw new Error(`Gagal ${actionName}: ${errText}`);
}

// Helper to create a folder in Google Drive
export async function createGoogleDriveFolder(accessToken: string, folderName: string, parentId?: string): Promise<string> {
  const metadata: any = {
    name: folderName,
    mimeType: "application/vnd.google-apps.folder",
  };

  if (parentId) {
    metadata.parents = [parentId];
  }

  const response = await fetchWithTimeout("https://www.googleapis.com/drive/v3/files", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(metadata),
  });

  await handleApiError(response, "membuat folder Google Drive");

  const data = await response.json();
  return data.id; // Return Folder ID
}

// Helper to check if a folder exists, otherwise create it
export async function getOrCreateFolder(accessToken: string, folderName: string, parentId?: string): Promise<string> {
  const cacheKey = `${accessToken.slice(-10)}:${parentId || "root"}:${folderName}`;
  const cached = folderLookupCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.id;
  }

  let queryStr = `name = '${folderName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  if (parentId) {
    queryStr += ` and '${parentId}' in parents`;
  } else {
    // Ensure root folder is ALWAYS inside the connected account's own "My Drive" (never a shared folder from another account)
    queryStr += ` and 'root' in parents and 'me' in owners`;
  }
  const query = encodeURIComponent(queryStr);
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${query}&spaces=drive&fields=files(id,name)`;

  const response = await fetchWithTimeout(searchUrl, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  await handleApiError(response, "mencari folder Google Drive");

  const data = await response.json();
  let resolvedId: string;
  if (data.files && data.files.length > 0) {
    resolvedId = data.files[0].id;
  } else {
    resolvedId = await createGoogleDriveFolder(accessToken, folderName, parentId);
  }

  folderLookupCache.set(cacheKey, {
    id: resolvedId,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  return resolvedId;
}

// Helper to create nested folders sequentially
export async function getOrCreateNestedFolder(accessToken: string, folderNames: string[]): Promise<string> {
  let parentId: string | undefined = undefined;
  for (const folderName of folderNames) {
    parentId = await getOrCreateFolder(accessToken, folderName, parentId);
  }
  return parentId!;
}

// Helper to upload or update a file (like the generated PDF Blob) in a specific Google Drive folder
export async function uploadFileToDrive(
  accessToken: string,
  folderId: string,
  fileName: string,
  fileBlob: Blob
): Promise<{ id: string; webViewLink: string }> {
  // 1. Check if a file with the same name already exists in this folder to avoid duplicates and keep file updated
  try {
    const q = `'${folderId}' in parents and name = '${fileName.replace(/'/g, "\\'")}' and trashed = false`;
    const checkRes = await fetchWithTimeout(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=1`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    if (checkRes.status === 401) {
      await handleApiError(checkRes, "memeriksa berkas Google Drive");
    }
    if (checkRes.ok) {
      const checkData = await checkRes.json();
      if (checkData.files && checkData.files.length > 0) {
        const existingFile = checkData.files[0];
        // Update content of existing file in place
        const updateRes = await fetchWithTimeout(
          `https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}?uploadType=media&fields=id,name,webViewLink`,
          {
            method: "PATCH",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": fileBlob.type || "application/pdf",
            },
            body: fileBlob,
          },
          45000
        );
        if (updateRes.status === 401) {
          await handleApiError(updateRes, "memperbarui berkas Google Drive");
        }
        if (updateRes.ok) {
          const updatedJson = await updateRes.json();
          const finalId = updatedJson.id || existingFile.id;
          return {
            id: finalId,
            webViewLink: updatedJson.webViewLink || existingFile.webViewLink || `https://drive.google.com/file/d/${finalId}/view`,
          };
        }
      }
    }
  } catch (lookupErr: any) {
    const msg = String(lookupErr?.message || "");
    if (msg.includes("TOKEN_EXPIRED_401") || msg.includes("timeout")) {
      throw lookupErr;
    }
    console.warn("Could not check/update existing file on Drive, falling back to upload:", lookupErr);
  }

  // 2. If not found or update failed, upload as a new file
  const metadata = {
    name: fileName,
    parents: [folderId],
  };

  const formData = new FormData();
  formData.append(
    "metadata",
    new Blob([JSON.stringify(metadata)], { type: "application/json" })
  );
  formData.append("file", fileBlob);

  const response = await fetchWithTimeout(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: formData,
    },
    45000
  );

  await handleApiError(response, "mengunggah berkas ke Google Drive");

  const uploaded = await response.json();
  return {
    id: uploaded.id,
    webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
  };
}

// Helper to export Attendance report to a new Google Sheet
export async function exportAttendanceToGoogleSheet(
  accessToken: string,
  title: string,
  headers: string[],
  rows: any[][]
): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
  // 1. Create a spreadsheet
  const createRes = await fetchWithTimeout("https://sheets.googleapis.com/v4/spreadsheets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      properties: {
        title: title,
      },
    }),
  });

  await handleApiError(createRes, "membuat spreadsheet baru di Google Sheets");

  const spreadsheet = await createRes.json();
  const spreadsheetId = spreadsheet.spreadsheetId;
  const spreadsheetUrl = spreadsheet.spreadsheetUrl;

  // 2. Prepare grid values
  const values = [headers, ...rows];

  // 3. Append the grid values to Sheet1
  const updateRes = await fetchWithTimeout(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/Sheet1!A1:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        values: values,
      }),
    }
  );

  await handleApiError(updateRes, "mengisi data ke Google Sheets");

  return { spreadsheetId, spreadsheetUrl };
}

// Helper to search files in Google Drive
export async function searchDriveFiles(
  accessToken: string,
  query: string
): Promise<Array<{ id: string; name: string; mimeType: string; webViewLink?: string; createdTime?: string; modifiedTime?: string; size?: string }>> {
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType,webViewLink,createdTime,modifiedTime,size)&pageSize=60&orderBy=modifiedTime desc`;
  const res = await fetchWithTimeout(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  await handleApiError(res, "mencari berkas di Google Drive");
  const data = await res.json();
  return data.files || [];
}

// Helper to download content of a file from Google Drive
export async function downloadDriveFileContent(accessToken: string, fileId: string): Promise<string> {
  const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
  const res = await fetchWithTimeout(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  await handleApiError(res, "mengunduh berkas dari Google Drive");
  return await res.text();
}

// Helper to move a file or folder in Google Drive to Trash
export async function trashDriveFileOrFolder(accessToken: string, fileId: string): Promise<void> {
  const res = await fetchWithTimeout(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ trashed: true }),
  });
  await handleApiError(res, "menghapus folder/berkas Google Drive");
}


