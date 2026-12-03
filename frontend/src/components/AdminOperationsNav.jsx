import { NavLink } from "react-router-dom";

const links = [
  ["Overview", "/ai-operations"],
  ["Workflow explorer", "/ai-operations/workflows"],
  ["Providers & models", "/ai-operations/providers"],
  ["Budget", "/ai-operations/budget"],
];

export default function AdminOperationsNav() {
  return (
    <nav
      aria-label="AI operations"
      className="mb-6 flex flex-wrap gap-2 border-b border-slate-200 pb-4"
    >
      {links.map(([label, path]) => (
        <NavLink
          key={path}
          to={path}
          end={path === "/ai-operations"}
          className={({ isActive }) =>
            `rounded-lg px-3 py-2 text-sm font-medium ${
              isActive
                ? "bg-brand-700 text-white"
                : "text-slate-700 hover:bg-slate-100"
            }`
          }
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
