import ApiHealthStatus from "../components/ApiHealthStatus.jsx";

export default function HomePage() {
  return (
    <div className="space-y-10">
      <div className="grid items-center gap-10 lg:grid-cols-[1.25fr_0.75fr]">
        <section>
          <p className="mb-4 text-sm font-semibold uppercase tracking-[0.16em] text-brand-600">
            AI-powered operations
          </p>
          <h1 className="max-w-3xl text-4xl font-bold leading-tight tracking-tight text-slate-950 sm:text-5xl">
            Run e-commerce operations with clarity and control.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-600">
            ShopWise AI unifies orders, complaints, invoices, refunds, and
            audit activity with responsible multi-model AI assistance.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a
              href="/login"
              className="rounded-lg bg-brand-700 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-brand-800"
            >
              Sign in
            </a>
            <a
              href="/register"
              className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Create customer account
            </a>
          </div>
        </section>

        <ApiHealthStatus />
      </div>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {[
          ["Complaint intelligence", "Structured AI classification for faster and more consistent support decisions."],
          ["Invoice analysis", "PDF text extraction and structured invoice intelligence within supported limitations."],
          ["Refund guidance", "Deterministic eligibility checks with clear, auditable recommendations."],
          ["Secure operations", "Role-based access and audit records across important business actions."],
        ].map(([title, description]) => (
          <article key={title} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-950">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">{description}</p>
          </article>
        ))}
      </section>
    </div>
  );
}
