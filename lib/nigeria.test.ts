import assert from "node:assert/strict";
import { test } from "node:test";
import { readCac } from "./nigeria";

const body = {
  data: [
    { approvedName: "Dangote Cement Plc", rcNumber: "RC 208767", status: "Active", companyRegistrationDate: "2005-11-04", companyId: 12 },
    { approvedName: "Dangote Cement Supplies Ltd", rcNumber: "RC 999", status: "Active", companyRegistrationDate: "2024-01-02", companyId: 13 },
    { approvedName: "Old Mill Ltd", rcNumber: "RC 100", status: "Struck Off", companyRegistrationDate: "1999-01-01" },
  ],
};

test("an exact active name is confirmed, and a similar name is not", () => {
  const hit = readCac("Dangote Cement Plc", body);
  assert.equal(hit.state, "active");
  assert.equal(hit.rc, "RC208767");
  assert.equal(hit.opened, "2005-11-04");
  const close = readCac("Dangote Industries Ltd", body);
  assert.equal(close.state, "absent");
});

test("a struck-off company is not called active, and an empty list is not a pass", () => {
  const dead = readCac("Old Mill Ltd", body);
  assert.equal(dead.state, "inactive");
  const none = readCac("Nobody Ltd", { data: [] });
  assert.equal(none.state, "absent");
  const broken = readCac("Nobody Ltd", { error: true });
  assert.equal(broken.state, "unreachable");
});
