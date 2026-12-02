"use client";

import { useEffect, useState, useRef, useCallback, useMemo } from "react";
import Header from "../reusable_components/Header";
import Search from "../reusable_components/Search";
import Pagination from "../reusable_components/Pagination";

import { fetchPapers, updatePaper, deletePaper } from "./actions";
import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";

//useAuthStore, authorize who can go in or not
import { useAuthStore } from "../store/useAuthStore";
//rerout someone
import { useRouter } from "next/navigation";

// campus/college/program/category on a paper are nested { id, name } objects
// — render the name instead of handing React the raw object.
function fieldLabel(value) {
  if (value && typeof value === "object") return value.name ?? "";
  return value ?? "";
}

export default function Dashboard() {
  //rerout
  const router = useRouter();

  //check admin or not
  const user = useAuthStore((s) => s.user);
  // super admin has everything an admin has
  const isAdmin =
    (user?.role === "campus_admin" &&
      user?.must_change_credentials === false) ||
    user?.role === "super_admin";

  const isNotVerified =
    user?.role === "campus_admin" && user?.must_change_credentials === true;

  const isSuperAdmin = user?.role === "super_admin";
  // an admin only manages papers from their own campus; super_admin manages all
  const myCampusId = user?.campus_id ?? user?.campus?.id ?? null;
  const canManagePaper = useCallback(
    (paper) =>
      isSuperAdmin ||
      (myCampusId != null &&
        String(paper.campus_id ?? paper.campus?.id) === String(myCampusId)),
    [isSuperAdmin, myCampusId],
  );
  const isLoading = useAuthStore((state) => state.isLoading);
  useEffect(() => {
    if (isLoading) return; // user data hasn't loaded yet on this refresh - wait
    console.log(isLoading, user);
    if (!isAdmin && isNotVerified) {
      console.log("Unauthorized Access Detected");
      router.push("/");
    }
  }, [isLoading, isAdmin, isNotVerified, router]);

  const [papers, setPapers] = useState([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // campus -> college -> program tree, same endpoint/shape Filter.js and
  // the campus editor use - needed so the edit overlay can offer real
  // dropdowns for campus/college/program instead of plain text
  const [locations, setLocations] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("https://capstone-backend-1yta.onrender.com/api/locations", {
      signal: controller.signal,
    })
      .then((res) => res.json())
      .then((json) => setLocations(json.campuses ?? json.data ?? json ?? []))
      .catch((err) => {
        if (err.name !== "AbortError") console.error(err);
      });
    return () => controller.abort();
  }, []);

  const [activePaper, setActivePaper] = useState(null); // controls the overlay

  //pagination useStates
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // admin search bar, in-place - see handleSearch below for why this
  // doesn't navigate to /search like it does everywhere else
  const [search, setSearch] = useState("");
  // which stat card is pressed: "all" | "thesis" | "capstone"
  const [typeFilter, setTypeFilter] = useState("all");

  //main fetching of papers from actions.js of /dashboard
  // pulled out of the effect so it can also be called after a successful
  // edit/delete - Laravel's update response only has flat *_id fields, not
  // the nested campus/college/program objects the card display needs, so
  // patching the list in place leaves those blank until a real re-fetch
  const refreshPapers = useCallback(async () => {
    // wait until we know who the user is (the list depends on their campus)
    if (isLoading || !isAdmin) return;
    if (!isSuperAdmin && myCampusId == null) {
      setPapers([]);
      setError("Your account isn't assigned to a campus.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const papersData = await fetchPapers(
        page,
        search,
        localStorage.getItem("token") || "",
        typeFilter === "all" ? "" : typeFilter,
      );
      // safety net: dedupe by id in case the backend query returns the
      // same paper twice for a page (e.g. a duplicating join) - this is
      // a symptom worth checking on the Laravel side too, not just here
      const deduped = Array.from(
        new Map((papersData.data ?? []).map((p) => [p.id, p])).values(),
      );
      // admins only ever see their own campus's papers. The backend must
      // enforce this too; this is the safety net on the screen
      // (and, as a second safety net, only the pressed paper type)
      setPapers(
        deduped
          .filter(canManagePaper)
          .filter((p) => typeFilter === "all" || p.paper_type === typeFilter),
      );
      setTotalPages(papersData.last_page ?? 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [
    page,
    search,
    typeFilter,
    isLoading,
    isAdmin,
    isSuperAdmin,
    myCampusId,
    canManagePaper,
  ]);

  useEffect(() => {
    refreshPapers();
  }, [refreshPapers]);

  // Search's onSearch prop - runs in place instead of routing to /search,
  // since this is the admin's own paginated list, not the public search
  // results page. A new search always starts back on page 1.
  const handleSearch = useCallback((term) => {
    setSearch(term);
    setPage(1);
  }, []);

  // pressing a stat card filters the list below by that paper type;
  // pressing the active one again (or "Papers") shows everything. A new
  // filter always starts back on page 1.
  const handleTypeSelect = useCallback((type) => {
    setTypeFilter((prev) => (prev === type ? "all" : type));
    setPage(1);
  }, []);

  const thesisTimer = useRef(null);
  const capstoneTimer = useRef(null);
  const totalTimer = useRef(null);

  const thesisCounterValue = useRef({ value: 0 });
  const capstoneCounterValue = useRef({ value: 0 });
  const totalCounterValue = useRef({ value: 0 });

  const [Analytics, setAnalytics] = useState(null);

  // The counts follow the logged-in user: a campus admin sees only their own
  // campus's numbers (from papers_by_campus_and_type, keyed by campus name),
  // the super admin sees the totals across every campus.
  const myCampusName =
    user?.campus?.name ??
    locations.find((c) => String(c.id) === String(myCampusId))?.name ??
    null;

  const stats = useMemo(() => {
    if (!Analytics) return null;
    const byCampus = Analytics.papers_by_campus_and_type ?? {};

    if (isSuperAdmin) {
      const sum = (type) =>
        Object.values(byCampus).reduce((n, c) => n + (c?.[type] ?? 0), 0);
      const thesis = Analytics.papers_thesis ?? sum("thesis");
      const capstone = Analytics.papers_capstone ?? sum("capstone");
      return {
        thesis,
        capstone,
        total: Analytics.total_papers ?? thesis + capstone,
      };
    }

    if (!myCampusName) return null; // campus name not known yet
    const mine = byCampus[myCampusName] ?? {};
    const thesis = mine.thesis ?? 0;
    const capstone = mine.capstone ?? 0;
    return { thesis, capstone, total: thesis + capstone };
  }, [Analytics, isSuperAdmin, myCampusName]);
  //analytics feetch
  useEffect(() => {
    async function loadAnalyticsData() {
      try {
        const response = await fetch(
          "https://capstone-backend-1yta.onrender.com/api/analytics",
        );
        if (!response.ok) {
          throw new Error(`Request failed: ${response.status}`);
        }
        const data = await response.json();
        setAnalytics(data);
        console.log(setAnalytics);
      } catch (error) {
        console.error("Failed to load data:", error);
      }
    }
    loadAnalyticsData();
  }, []);

  // analytics animation
  useGSAP(() => {
    if (!stats) return;

    console.log("useGSAP ran, mounting fresh");

    // on counterValue.current, change the value on whatever is the current amount of papers available to a campus or research paper so that itll count from 0 to current amount
    gsap.to(thesisCounterValue.current, {
      value: stats.thesis,
      duration: 3,
      ease: "power2.out",
      onUpdate: () => {
        if (thesisTimer.current) {
          thesisTimer.current.textContent = Math.floor(
            thesisCounterValue.current.value,
          );
        }
      },
    });
    // on counterValue.current, change the value on whatever is the current amount of papers available to a campus or research paper so that itll count from 0 to current amount
    gsap.to(capstoneCounterValue.current, {
      value: stats.capstone,
      duration: 3,
      ease: "power2.out",
      onUpdate: () => {
        if (capstoneTimer.current) {
          capstoneTimer.current.textContent = Math.floor(
            capstoneCounterValue.current.value,
          );
        }
      },
    });
    // campus counter animations
    gsap.to(totalCounterValue.current, {
      value: stats.total,
      ease: "power2.out",

      onUpdate: () => {
        if (totalTimer.current) {
          totalTimer.current.textContent = Math.floor(
            totalCounterValue.current.value,
          );
        }
      },
    });
  }, [stats?.thesis, stats?.capstone, stats?.total]);

  async function handleSave(updatedPaper) {
    const body = new FormData();
    body.append("title", updatedPaper.title);
    body.append("researchers", updatedPaper.researchers);
    body.append("abstract", updatedPaper.abstract);
    body.append("year", updatedPaper.year);
    body.append("paper_type", updatedPaper.paper_type);
    // campus/college/program/category come from the cascading dropdowns in
    // the overlay, so these are always ids (unchanged ones if untouched)
    body.append(
      "campus_id",
      isSuperAdmin ? updatedPaper.campus_id : myCampusId,
    );
    body.append("college_id", updatedPaper.college_id);
    body.append("program_id", updatedPaper.program_id);
    body.append("category_id", updatedPaper.category_id);
    if (updatedPaper.newFile) {
      body.append("file", updatedPaper.newFile);
    }
    body.append("token", localStorage.getItem("token") || "");

    // returns a result object instead of touching page-level state, so
    // the overlay can show its own success/error message and decide
    // when to close itself
    try {
      const result = await updatePaper(updatedPaper.id, body);
      if (!result?.ok) {
        // already a plain sentence from actions.js (Laravel's text isn't shown)
        return {
          success: false,
          message: result?.message || "The changes couldn't be saved.",
        };
      }
      // re-fetch instead of patching the list in place - Laravel's update
      // response doesn't include the nested campus/college/program objects
      // the card needs, so this is what makes the change show up without
      // a manual hard refresh
      await refreshPapers();
      return { success: true, message: "Paper updated successfully." };
    } catch {
      return {
        success: false,
        message: "Something went wrong while saving. Please try again.",
      };
    }
  }

  async function handleDelete(paper) {
    try {
      await deletePaper(paper.id, localStorage.getItem("token") || "");
      await refreshPapers();
      return { success: true, message: "Paper deleted." };
    } catch (err) {
      return {
        success: false,
        message: err.message || "Failed to delete paper.",
      };
    }
  }

  return (
    <div className="font-urbanist min-h-screen bg-white">
      <Header />
      <div className="mx-auto flex max-w-6xl flex-1 flex-col px-6 py-10 text-black sm:px-10">
        <div className="flex flex-col">
          <div className="flex flex-col gap-1 border-b border-black/10 pb-6">
            <p className="text-xs tracking-[0.2em] text-[#242423]/50 uppercase">
              Overview
            </p>
            <h1 className="font-cormorant_infant text-6xl text-[#800000]">
              Dashboard
            </h1>
            {isAdmin && (
              <p className="text-sm text-[#242423]/60">
                {isSuperAdmin
                  ? "Showing totals for all campuses"
                  : `Showing totals for ${myCampusName ?? "your"} campus`}
              </p>
            )}
          </div>

          {error && (
            <p className="mt-4 border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">
              {error}
            </p>
          )}

          <div className="flex flex-col gap-16">
            {/* stat cards */}
            <div className="mt-10 grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-black/10 bg-black/10 sm:grid-cols-3">
              <StatCard
                label="Thesis"
                ref={thesisTimer}
                active={typeFilter === "thesis"}
                onClick={() => handleTypeSelect("thesis")}
              />
              <StatCard
                label="Capstone"
                ref={capstoneTimer}
                active={typeFilter === "capstone"}
                onClick={() => handleTypeSelect("capstone")}
              />
              <StatCard
                label="Papers"
                ref={totalTimer}
                active={typeFilter === "all"}
                onClick={() => handleTypeSelect("all")}
              />
            </div>

            <div className="max-w-md">
              <Search onSearch={handleSearch} />
              {search && (
                <p className="mt-2 text-xs text-gray-500">
                  Showing results for "{search}"
                </p>
              )}
            </div>

            <div className="flex flex-col gap-4">
              {loading ? (
                <p className="text-sm text-gray-500">Loading papers…</p>
              ) : papers.length === 0 ? (
                <p className="text-sm text-gray-500">No papers found.</p>
              ) : (
                papers.map((paper) => (
                  <PaperCard
                    key={paper.id}
                    paper={paper}
                    isAdmin={isAdmin}
                    onView={() => setActivePaper(paper)}
                  />
                ))
              )}
            </div>
          </div>
        </div>
        {totalPages > 1 && (
          <div className="my-5 flex items-end justify-end border-t border-black/10 pt-5 text-black">
            <Pagination
              currentPage={page}
              totalPages={totalPages}
              onPageChange={(newPage) => setPage(newPage)}
            />
          </div>
        )}
      </div>

      {activePaper && (
        <PaperOverlay
          paper={activePaper}
          onClose={() => setActivePaper(null)}
          onSave={handleSave}
          onDelete={handleDelete}
          locations={locations}
          lockCampus={!isSuperAdmin}
        />
      )}
    </div>
  );
}

function StatCard({ label, ref, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex h-52 w-full cursor-pointer flex-col justify-between px-6 py-8 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[#800000] ${
        active
          ? "bg-[#800000] text-white"
          : "bg-white text-black hover:bg-[#fffff6]"
      }`}
    >
      <div>
        <p
          className={`text-xs leading-none font-light tracking-wide uppercase ${
            active ? "text-white/70" : "text-[#242423]/50"
          }`}
        >
          Total
        </p>
        <p
          className={`font-cormorant_infant text-3xl leading-none italic ${
            active ? "text-white" : "text-[#800000]"
          }`}
        >
          {label}
        </p>
      </div>
      <h1
        ref={ref}
        className="w-full text-right text-7xl leading-none font-light tabular-nums"
      >
        0
      </h1>
    </button>
  );
}

function PaperCard({ paper, isAdmin, onView }) {
  return (
    <div
      className="cursor-pointer rounded-2xl border border-gray-200 bg-white p-5 shadow transition hover:border-gray-300"
      onClick={onView}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-base font-medium">{paper.title}</p>
          <p className="text-sm text-gray-500">{paper.researchers}</p>
        </div>

        {isAdmin && (
          <p className="shrink-0 text-xs text-gray-400">Click card to edit</p>
        )}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-gray-100 pt-3 sm:grid-cols-3">
        <Field label="Campus" value={fieldLabel(paper.campus)} />
        <Field label="College" value={fieldLabel(paper.college)} />
        <Field label="Program" value={fieldLabel(paper.program)} />
        <Field label="Year" value={paper.year} />
        <Field label="File type" value={formatPaperType(paper.paper_type)} />
      </div>
    </div>
  );
}

function formatPaperType(value) {
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function Field({ label, value }) {
  return (
    <div>
      <p className="text-[11px] text-gray-400">{label}</p>
      <p className="text-sm">{value}</p>
    </div>
  );
}

// the overlay doubles as the edit form and the delete trigger.
function PaperOverlay({
  paper,
  onClose,
  onSave,
  onDelete,
  locations,
  lockCampus,
}) {
  // campus/college/program on `paper` are nested { id, name } objects -
  // pull out plain values for the editable fields, and keep the ids
  // around unchanged so handleSave can send them back even though
  // they're not editable here yet
  const [form, setForm] = useState({
    ...paper,
    campus_id: paper.campus_id ?? paper.campus?.id,
    college_id: paper.college_id ?? paper.college?.id,
    program_id: paper.program_id ?? paper.program?.id,
    category_id: paper.category_id ?? paper.category?.id,
  });
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState(null); // { type: "error"|"success", message }

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  // cascading campus -> college -> program options, derived from the
  // currently selected ids (same tree Filter.js uses)
  const selectedCampus = locations.find((c) => c.id === Number(form.campus_id));
  const collegeOptions = selectedCampus?.colleges ?? [];
  const selectedCollege = collegeOptions.find(
    (c) => c.id === Number(form.college_id),
  );
  const programOptions = selectedCollege?.programs ?? [];
  // each category row belongs to one program, so the options are simply
  // whatever categories hang off the selected program
  const selectedProgram = programOptions.find(
    (p) => p.id === Number(form.program_id),
  );
  const categoryOptions = selectedProgram?.categories ?? [];

  function handleCampusChange(id) {
    // changing campus invalidates whatever college/program/category was
    // selected, since they belong to the old campus's tree
    setForm((prev) => ({
      ...prev,
      campus_id: id,
      college_id: "",
      program_id: "",
      category_id: "",
    }));
  }

  function handleCollegeChange(id) {
    setForm((prev) => ({
      ...prev,
      college_id: id,
      program_id: "",
      category_id: "",
    }));
  }

  function handleProgramChange(id) {
    // a category only makes sense under its own program, so it resets when
    // the program changes - and if the new program has exactly one
    // category, just pick it for them
    const program = programOptions.find((p) => p.id === Number(id));
    const categories = program?.categories ?? [];
    setForm((prev) => ({
      ...prev,
      program_id: id,
      category_id: categories.length === 1 ? String(categories[0].id) : "",
    }));
  }

  async function handleSubmit() {
    setSaving(true);
    setFeedback(null);
    const result = await onSave(form);
    setSaving(false);

    if (result?.success) {
      setFeedback({ type: "success", message: result.message });
      setTimeout(onClose, 1200); // let them see the success message, then close
    } else {
      setFeedback({
        type: "error",
        message: result?.message || "Failed to save changes.",
      });
    }
  }

  async function handleConfirmDelete() {
    setDeleting(true);
    setFeedback(null);
    const result = await onDelete(paper);
    setDeleting(false);

    if (result?.success) {
      setFeedback({ type: "success", message: result.message });
      setTimeout(onClose, 1000);
    } else {
      setFeedback({
        type: "error",
        message: result?.message || "Failed to delete paper.",
      });
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-white p-6 sm:max-w-md sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between">
          <h2 className="text-lg font-medium text-[#242423]">Edit Paper</h2>
          <button
            onClick={onClose}
            className="text-2xl leading-none text-gray-400 hover:text-gray-600"
          >
            ×
          </button>
        </div>

        {feedback && (
          <p
            className={`mb-4 rounded-md border px-3 py-2 text-sm ${
              feedback.type === "success"
                ? "border-green-200 bg-green-50 text-green-600"
                : "border-red-200 bg-red-50 text-red-600"
            }`}
          >
            {feedback.message}
          </p>
        )}

        {!confirmingDelete ? (
          <>
            <div className="flex flex-col gap-3">
              <EditField
                label="Title"
                value={form.title}
                onChange={(v) => updateField("title", v)}
              />
              <EditField
                label="Researchers"
                value={form.researchers}
                onChange={(v) => updateField("researchers", v)}
              />
              <EditTextarea
                label="Abstract"
                value={form.abstract}
                onChange={(v) => updateField("abstract", v)}
              />

              <div className="grid grid-cols-2 gap-3">
                <SelectField
                  label="Campus"
                  value={form.campus_id}
                  onChange={handleCampusChange}
                  options={locations}
                  disabled={lockCampus}
                />
                <SelectField
                  label="College"
                  value={form.college_id}
                  onChange={handleCollegeChange}
                  options={collegeOptions}
                  disabled={!form.campus_id}
                />
                <SelectField
                  label="Program"
                  value={form.program_id}
                  onChange={handleProgramChange}
                  options={programOptions}
                  disabled={!form.college_id}
                />
                <SelectField
                  label="Category"
                  value={form.category_id}
                  onChange={(v) => updateField("category_id", v)}
                  options={categoryOptions}
                  disabled={!form.program_id}
                />
                <EditField
                  label="Year"
                  value={form.year}
                  onChange={(v) => updateField("year", v)}
                />
                <PaperTypeField
                  value={form.paper_type}
                  onChange={(v) => updateField("paper_type", v)}
                />
              </div>

              <label className="block">
                <span className="text-[11px] text-gray-400">File</span>
                <p className="mb-1 text-sm text-blue-600">
                  {form.newFile ? form.newFile.name : form.file}
                </p>
                <input
                  type="file"
                  onChange={(e) => updateField("newFile", e.target.files[0])}
                  className="text-sm text-black"
                  onClick={(e) => e.stopPropagation()}
                />
              </label>
            </div>

            <div className="mt-6 flex gap-2 border-t border-gray-100 pt-4">
              <button
                onClick={handleSubmit}
                disabled={saving}
                className="flex-1 rounded-md border border-[#071437] bg-white py-2 text-sm font-medium text-[#071437] transition-colors duration-200 hover:bg-[#071437] hover:text-white disabled:opacity-60"
              >
                {saving ? "Saving…" : "Submit edit"}
              </button>
              <button
                onClick={() => setConfirmingDelete(true)}
                className="flex-1 rounded-md border border-red-400 bg-white py-2 text-sm font-medium text-red-600 transition-colors duration-200 hover:bg-red-600 hover:text-white"
              >
                Delete
              </button>
            </div>
          </>
        ) : (
          <div className="pt-2 text-black">
            <p className="text-base font-medium">Confirm delete?</p>
            <p className="mt-1 text-sm text-gray-500">This cannot be undone.</p>

            <div className="mt-6 flex gap-2">
              <button
                onClick={() => {
                  setConfirmingDelete(false);
                  setFeedback(null);
                }}
                className="flex-1 rounded-md border border-gray-300 py-2 text-sm font-medium hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="flex-1 rounded-md bg-red-600 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deleting ? "Deleting…" : "Yes, delete"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// fixed dropdown instead of free text - Laravel validates paper_type
// against an exact set of values ("thesis"/"capstone"), so a text field
// lets through typos and case mismatches (like "Capstone") that a select
// simply can't produce
function PaperTypeField({ value, onChange }) {
  return (
    <label className="block text-black">
      <span className="text-[11px] text-[#242423]">Paper Type</span>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        className="mt-0.5 w-full rounded-md border border-gray-300 p-2 text-sm"
      >
        <option value="" disabled>
          Select Paper Type
        </option>
        <option value="thesis">Thesis</option>
        <option value="capstone">Capstone</option>
      </select>
    </label>
  );
}

function SelectField({ label, value, onChange, options, disabled }) {
  return (
    <label className="block text-black">
      <span className="text-[11px] text-[#242423]">{label}</span>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="mt-0.5 w-full rounded-md border border-gray-300 p-2 text-sm disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400"
      >
        <option value="" disabled>
          Select {label}
        </option>
        {options.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function EditField({ label, value, onChange }) {
  return (
    <label className="block text-black">
      <span className="text-[11px] text-[#242423]">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-0.5 w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm focus:border-gray-400 focus:outline-none"
      />
    </label>
  );
}

function EditTextarea({ label, value, onChange }) {
  return (
    <label className="block text-black">
      <span className="text-[11px] text-[#242423]">{label}</span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        className="mt-0.5 w-full resize-none rounded-md border border-gray-200 px-2 py-1.5 text-sm focus:border-gray-400 focus:outline-none"
      />
    </label>
  );
}
