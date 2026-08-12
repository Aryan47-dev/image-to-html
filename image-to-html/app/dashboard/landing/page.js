import LandingRecreator from "@/components/LandingRecreator";

export default function LandingDashboard() {
  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight">Landing Page to HTML</h1>
        <p className="mt-2 text-gray-500">
          Upload a screenshot of a landing page and get back a single self-contained HTML file
          with inline CSS and vanilla JS — responsive, interactive, ready to deploy.
        </p>
      </div>
      <LandingRecreator />
    </>
  );
}
