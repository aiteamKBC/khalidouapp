import { useState } from "react";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { CheckCheck, Inbox } from "lucide-react";
import {
  type House,
  type Proposal,
  type Test,
  type Page,
  type Viewer,
  downloadTest,
  useList,
  useWrite,
} from "./client";
import { Status, PageControls, RecordCard } from "./Shared";
import "./work.css";

export function Proposals({ v }: { v: Viewer }) {
  const [offset, set] = useState(0);
  const list = useList<Page<Proposal>>(v, "requests?offset=" + offset);
  const houses = useList<House[]>(v, "houses");
  const send = useWrite(v);
  const [key, renew] = useState(() => crypto.randomUUID());
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = Object.fromEntries(new FormData(form));
          send.mutate(
            { path: "requests", body: { ...data, key } },
            {
              onSuccess: () => {
                form.reset();
                renew(crypto.randomUUID());
                set(0);
              },
            },
          );
        }}
      >
        <h3>Propose work</h3>
        <p>A manager decides who will do this work. Sending it does not assign it to you.</p>
        <fieldset disabled={send.isPending}>
          <div className="wf-two">
            <label>
              Send to
              <select name="house_id" required defaultValue="">
                <option value="" disabled>
                  Choose a team
                </option>
                {houses.data?.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                    {h.company ? " · Company" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Title
              <input name="title" required maxLength={200} />
            </label>
          </div>
          <label>
            What needs to change?
            <textarea name="description" required maxLength={4000} rows={3} />
          </label>
          <button className="wf-primary">Send request</button>
        </fieldset>
        {send.isSuccess && <span role="status">Request sent</span>}
        <Status error={send.error || houses.error} />
      </form>
      <h3>My proposals</h3>
      <Status error={list.error} loading={list.isPending} />
      {list.data?.items.length === 0 && <p>No proposals yet.</p>}
      {list.data?.items.map((row) => (
        <RecordCard key={row.id} title={row.title} state={row.state}>
          <p>
            {row.house} · {row.description}
          </p>
          {row.reason && <p>Manager feedback · {row.reason}</p>}
        </RecordCard>
      ))}
      <PageControls offset={offset} set={set} more={list.data?.more} />
    </>
  );
}

function TestCard({ v, row }: { v: Viewer; row: Test }) {
  const decision = useWrite(v);
  const [note, type] = useState("");
  const [failed, fail] = useState(false);
  const submit = (result: string) =>
    decision.mutate({ path: "tests/" + row.id, body: { result, note } });
  return (
    <RecordCard title={row.title} state={"Revision " + row.revision}>
      <p dir="auto">{row.description}</p>
      <p dir="auto">{row.note}</p>
      {row.files.map((f) => (
        <button
          type="button"
          key={f.id}
          onClick={() => void downloadTest(v, row, f).catch(() => fail(true))}
        >
          Download · {f.name}
        </button>
      ))}
      {failed && <p role="alert">This file is unavailable. Refresh your queue.</p>}
      <label>
        Test notes
        <textarea
          maxLength={1500}
          value={note}
          onChange={(ev) => type(ev.target.value)}
          placeholder="What did you check? Include any fixes needed."
        />
      </label>
      <div className="wf-actions">
        <button disabled={decision.isPending || !note.trim()} onClick={() => submit("return")}>
          Return for changes
        </button>
        <button
          disabled={decision.isPending || !note.trim()}
          className="wf-primary"
          onClick={() => submit("pass")}
        >
          Pass to approver
        </button>
      </div>
      <Status error={decision.error} />
    </RecordCard>
  );
}

export function Tests({ v }: { v: Viewer }) {
  const [offset, set] = useState(0);
  const list = useList<Page<Test>>(v, "tests?offset=" + offset);
  return (
    <>
      <div className="wf-title">
        <h3>Assigned tests</h3>
        <button type="button" onClick={() => void list.refetch()}>
          Refresh
        </button>
      </div>
      <Status error={list.error} loading={list.isPending} />
      {list.data?.items.length === 0 && <p>No deliveries waiting for your test.</p>}
      {list.data?.items.map((row) => (
        <TestCard key={row.id} row={row} v={v} />
      ))}
      <PageControls offset={offset} set={set} more={list.data?.more} />
    </>
  );
}

export function EmployeePanel({
  token,
  tab,
  show,
}: {
  token: string;
  tab: string;
  show: (value: string) => void;
}) {
  const v = { employee: true, scope: jwtSubjectScopeKey(token), token };
  return (
    <section className="work-flow" dir="ltr" lang="en">
      <div className="wf-actions">
        <button
          type="button"
          aria-expanded={tab === "request"}
          onClick={() => show(tab === "request" ? "" : "request")}
        >
          <Inbox size={16} />
          Work requests
        </button>
        <button
          type="button"
          aria-expanded={tab === "test"}
          onClick={() => show(tab === "test" ? "" : "test")}
        >
          <CheckCheck size={16} />
          My tests
        </button>
      </div>
      {tab === "request" && <Proposals key={v.scope} v={v} />}
      {tab === "test" && <Tests key={v.scope} v={v} />}
    </section>
  );
}
