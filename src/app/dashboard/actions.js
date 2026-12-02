"use server";

// Same pattern as /upload/actions.js - point this at your Laravel LAN IP.
const API_URL = "https://capstone-backend-1yta.onrender.com/api"; // TODO: swap in your actual LAN IP

export async function fetchPapers(
  page,
  search = "",
  token = "",
  paperType = "",
) {
  // sort=oldest asks Laravel for oldest-first, so newly added papers land at
  // the end of the list (the last page). Ordering has to happen on the
  // backend: the list is paginated, so sorting in the browser could only
  // shuffle the 5 papers already on screen.
  const params = new URLSearchParams({ page, sort: "oldest" });
  if (search) params.append("search", search);
  // "thesis" or "capstone" (the dashboard's stat cards); empty means both
  if (paperType) params.append("paper_type", paperType);
  // The token tells Laravel who is asking, so it can limit an admin to their
  // own campus's papers (super_admin gets everything). It runs server-side
  // here, so the dashboard passes the token in from localStorage.
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_URL}/admin/papers?${params}`, {
    headers,
    cache: "no-store",
  });

  if (!res.ok) {
    // the body shows in the terminal running `npm run dev`; it says WHY Laravel refused
    const body = await res.text();
    console.error(
      `fetchPapers failed: ${res.status} ${res.url} - ${body.slice(0, 300)}`,
    );
    throw new Error(`Failed to fetch papers (${res.status})`);
  }

  return res.json();
}

// Plain-language names for the fields Laravel can complain about
const FIELD_LABELS = {
  title: "Title",
  researchers: "Researchers",
  abstract: "Abstract",
  year: "Year",
  paper_type: "Paper type",
  campus_id: "Campus",
  college_id: "College",
  program_id: "Program",
  category_id: "Category",
  file: "File",
};

// Turns a failed edit into a short sentence for the person using the page.
// Laravel's own error text is never passed on (it is only logged below).
function phraseUpdateError(status, bodyText) {
  if (status === 401) return "Your session has expired. Please log in again.";
  if (status === 403) return "You're not allowed to edit this paper.";
  if (status === 404) {
    return "This paper could not be found. Refresh the page and try again.";
  }
  if (status === 413)
    return "The file is too large. Please choose a smaller PDF.";
  if (status === 422) {
    let fields = [];
    try {
      fields = Object.keys(JSON.parse(bodyText)?.errors ?? {});
    } catch {
      // not JSON: fall through to the general sentence
    }
    const labels = [
      ...new Set(fields.map((f) => FIELD_LABELS[f]).filter(Boolean)),
    ];
    return labels.length > 0
      ? `Please check these fields and try again: ${labels.join(", ")}.`
      : "Some of the details aren't valid. Please check them and try again.";
  }
  if (status >= 500) {
    return "Something went wrong on the server. Please try again in a moment.";
  }
  return "The changes couldn't be saved. Please try again.";
}

// Called from the dashboard overlay's "Submit edit" button.
// Always sends FormData (not JSON) since a replacement file may be attached -
// same POST + _method=PUT workaround used for multipart updates in Laravel.
//
// It RETURNS { ok, message } instead of throwing: a message thrown from a
// server action is replaced by a generic one in production builds, so a
// returned message is what actually reaches the screen.

//update paper

export async function updatePaper(id, formData) {
  formData.append("_method", "PUT");
  // token travels inside the FormData (same pattern as submitUpload) since
  // this runs server-side and can't read the browser's localStorage itself -
  // pull it out here so it isn't also sent as a stray form field to Laravel
  const token = formData.get("token")?.toString().trim() || "";
  formData.delete("token");

  let res;
  try {
    res = await fetch(`${API_URL}/papers/${id}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    });
  } catch {
    return {
      ok: false,
      message:
        "Could not reach the server. Please check your connection and try again.",
    };
  }

  if (!res.ok) {
    // the real reason stays in the terminal running `npm run dev`
    const errorText = await res.text();
    console.error(`updatePaper failed: ${res.status} - ${errorText}`);
    return { ok: false, message: phraseUpdateError(res.status, errorText) };
  }

  return { ok: true, data: await res.json().catch(() => null) };
}

// Called from the overlay's "Yes, delete" confirmation step.
export async function deletePaper(id, token) {
  const res = await fetch(`${API_URL}/papers/${id}`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const errorText = await res.text();
    console.error(`deletePaper failed: ${res.status} - ${errorText}`);
    throw new Error(errorText || "Failed to delete paper");
  }

  return true;
}
