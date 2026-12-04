"use client";
import { useEffect } from "react";
import { CREW_FIELD } from "@/lib/forms";

/**
 * Adds the crew of the page a form sits on (CrewScope's `data-crew`) to
 * everything the form submits. `formdata` fires whenever a form's data is
 * collected, by the browser or by React, so plain forms, ActionForm and
 * ConfirmForm all carry it. Without JavaScript there's no stamp and actions
 * use the current crew.
 */
export function CrewStamp() {
  useEffect(() => {
    const stamp = (e: FormDataEvent) => {
      const scope = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-crew]") : null;
      const crew = scope?.dataset.crew;
      if (crew && !e.formData.has(CREW_FIELD)) e.formData.append(CREW_FIELD, crew);
    };
    // formdata doesn't bubble: listen in the capture phase.
    document.addEventListener("formdata", stamp, true);
    return () => document.removeEventListener("formdata", stamp, true);
  }, []);
  return null;
}
