import { callFrappe, type FrappeResult } from "@/lib/api/frappe";

type Row = Record<string, unknown>;

/**
 * Submit a document the way the desk does: load the freshest full document and
 * hand *that* to `frappe.client.submit`.
 *
 * Frappe builds the object it submits from the dict you send
 * (`Document.init_from_dict` — nothing is loaded from the database), so a
 * `{ doctype, name }` stub carries no `modified` and Frappe's optimistic-lock
 * check answers: "<name> (DocType) has been modified after you have opened it."
 * Sending the doc fetched immediately before the submit passes that check and
 * keeps the desk's submit-time validations (stock, GL, permissions) intact.
 */
export async function submitFreshDocument(
  sid: string,
  doctype: string,
  name: string
): Promise<FrappeResult<Row>> {
  const fresh = await callFrappe<Row>(
    `frappe.client.get?doctype=${encodeURIComponent(doctype)}&name=${encodeURIComponent(name)}`,
    { sid }
  );
  if (!fresh.ok) return fresh;
  return callFrappe<Row>("frappe.client.submit", {
    httpMethod: "POST",
    body: { doc: fresh.data },
    sid,
  });
}
