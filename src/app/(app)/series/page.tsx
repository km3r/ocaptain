import { redirect } from "next/navigation";

// Series are listed on /events; this keeps /series a valid URL.
export default function SeriesIndex() {
  redirect("/events");
}
