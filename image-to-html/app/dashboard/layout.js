import DashboardNav from "@/components/DashboardNav";
import { logout } from "@/lib/actions";

export default function DashboardLayout({ children }) {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12">
      <div className="mb-8 flex items-center justify-between gap-4">
        <DashboardNav />
        <form action={logout}>
          <button
            type="submit"
            className="whitespace-nowrap text-sm text-gray-500 hover:text-gray-900 dark:hover:text-gray-100"
          >
            Log out
          </button>
        </form>
      </div>
      {children}
    </main>
  );
}
