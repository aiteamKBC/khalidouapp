// E8: private support. Static, calm, and it loads nothing: opening this page
// sends no request and records nothing beyond a normal page load.
export function EmployeeSupport() {
  return (
    <section className="k-card ea-support" aria-labelledby="ea-support-title">
      <div className="px-4 pt-4 pb-1">
        <h2
          id="ea-support-title"
          className="font-ew-heading text-[15px] font-semibold text-ew-plum"
        >
          Support
        </h2>
        <p className="mt-1 max-w-[64ch] text-[12.5px] leading-relaxed text-ew-ink-2">
          This page is only information. Opening it sends nothing to Khaliduo.
        </p>
      </div>
      <div className="grid gap-px bg-ew-line md:grid-cols-2">
        <article>
          <h3>If work feels heavy</h3>
          <p>
            Talk to someone you trust: your team leader, HR, or a colleague. You don't need a reason
            or a form, and you can ask for the conversation to stay private.
          </p>
        </article>
        <article>
          <h3>The wellbeing check-in</h3>
          <p>
            It appears in your list when it opens. It is optional and private. While it is open,
            tracker screenshots pause.
          </p>
        </article>
        <article>
          <h3>Something at work isn't right</h3>
          <p>
            Unfair treatment, conduct you're uneasy about, or a safety worry can be raised with HR
            directly. You can ask HR how your concern will be handled before you share details.
          </p>
        </article>
        <article>
          <h3>The staff survey</h3>
          <p>
            It opens on the 10th for seven days. No name or employee ID is stored with your answers,
            and saying which team you're in is optional.
          </p>
        </article>
        <article className="md:col-span-2">
          <h3>If you or someone else is in danger</h3>
          <p>Contact your local emergency services straight away.</p>
        </article>
      </div>
    </section>
  );
}
