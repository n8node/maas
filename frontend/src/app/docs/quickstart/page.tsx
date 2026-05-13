import { notFound } from "next/navigation";

/** Quickstart is hidden from the product UI; direct visits get 404. */
export default function QuickstartPage() {
  notFound();
}
