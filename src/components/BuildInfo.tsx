"use client";

export default function BuildInfo() {
  const commitSha = process.env.NEXT_PUBLIC_COMMIT_SHA;
  const buildTime = process.env.NEXT_PUBLIC_BUILD_TIME;

  if (!commitSha || commitSha === "unknown") {
    return null;
  }

  const shortSha = commitSha.substring(0, 7);
  const githubUrl = `https://github.com/cedricfontaine/le-rem-est-en-panne/commit/${commitSha}`;

  return (
    <div className="text-xs text-gray-400 mt-4 pt-4 border-t border-gray-200">
      <p>
        Build:{" "}
        <a
          href={githubUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono hover:text-gray-600 underline"
          title={`Commit: ${commitSha}`}
        >
          {shortSha}
        </a>
        {buildTime && buildTime !== "unknown" && (
          <span className="ml-2" title={`Built: ${new Date(buildTime).toLocaleString()}`}>
            ({new Date(buildTime).toLocaleDateString("fr-CA", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })})
          </span>
        )}
      </p>
    </div>
  );
}
