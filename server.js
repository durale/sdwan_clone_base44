const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = __dirname;
const INDEX_PATH = path.join(ROOT_DIR, "index.html");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const projects = [];

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function parseRequestBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

function createProjectId() {
  const random = Math.random().toString(36).slice(2, 8);
  return `project_${Date.now()}_${random}`;
}

function applyListParams(items, searchParams) {
  const skip = Number(searchParams.get("skip") || "0");
  const limit = Number(searchParams.get("limit") || String(items.length));
  return items.slice(Math.max(skip, 0), Math.max(skip, 0) + Math.max(limit, 0));
}

function filterProjects(query) {
  if (!query || typeof query !== "object") {
    return [...projects];
  }

  return projects.filter((project) =>
    Object.entries(query).every(([key, value]) => project[key] === value),
  );
}

async function handleApiRequest(req, res, pathname, searchParams) {
  const appIdMatch = pathname.match(/^\/api\/apps\/([^/]+)/);
  const appId = appIdMatch ? appIdMatch[1] : "";

  if (
    req.method === "GET" &&
    /^\/api\/apps\/public\/prod\/public-settings\/by-id\/[^/]+$/.test(pathname)
  ) {
    sendJson(res, 200, { app_id: appId || "local-clone", name: "SD-WAN clone" });
    return;
  }

  if (req.method === "GET" && /^\/api\/apps\/[^/]+\/entities\/User\/me$/.test(pathname)) {
    sendJson(res, 200, {
      id: "local-user",
      role: "admin",
      email: "local@sdwan-clone.test",
      full_name: "Local User",
    });
    return;
  }

  if (req.method === "GET" && /^\/api\/apps\/[^/]+\/entities\/Project\/filter$/.test(pathname)) {
    let query = {};
    const rawQuery = searchParams.get("q");
    if (rawQuery) {
      try {
        query = JSON.parse(rawQuery);
      } catch {
        query = {};
      }
    }

    const filtered = applyListParams(filterProjects(query), searchParams);
    sendJson(res, 200, filtered);
    return;
  }

  if (req.method === "GET" && /^\/api\/apps\/[^/]+\/entities\/Project$/.test(pathname)) {
    sendJson(res, 200, applyListParams([...projects], searchParams));
    return;
  }

  const projectByIdMatch = pathname.match(/^\/api\/apps\/[^/]+\/entities\/Project\/([^/]+)$/);
  if (projectByIdMatch) {
    const projectId = projectByIdMatch[1];
    const projectIndex = projects.findIndex((project) => project.id === projectId);

    if (req.method === "GET") {
      if (projectIndex === -1) {
        sendJson(res, 404, { message: "Project not found" });
      } else {
        sendJson(res, 200, projects[projectIndex]);
      }
      return;
    }

    if (req.method === "PUT" || req.method === "PATCH") {
      if (projectIndex === -1) {
        sendJson(res, 404, { message: "Project not found" });
        return;
      }

      const body = await parseRequestBody(req);
      projects[projectIndex] = {
        ...projects[projectIndex],
        ...body,
        updated_date: new Date().toISOString(),
      };
      sendJson(res, 200, projects[projectIndex]);
      return;
    }

    if (req.method === "DELETE") {
      if (projectIndex !== -1) {
        projects.splice(projectIndex, 1);
      }
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  if (req.method === "POST" && /^\/api\/apps\/[^/]+\/entities\/Project$/.test(pathname)) {
    const body = await parseRequestBody(req);
    const now = new Date().toISOString();
    const newProject = {
      id: createProjectId(),
      app_id: appId || "local-clone",
      project_name: body.project_name || "Untitled project",
      client_name: body.client_name || "Unknown client",
      sales_contact: body.sales_contact || "",
      priority: body.priority || "medium",
      notes: body.notes || "",
      architect_email: body.architect_email || "",
      implementation_engineer: body.implementation_engineer || "",
      created_date: now,
      updated_date: now,
      ...body,
    };
    projects.unshift(newProject);
    sendJson(res, 200, newProject);
    return;
  }

  if (req.method === "POST" && /^\/api\/apps\/[^/]+\/analytics\/track\/batch$/.test(pathname)) {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && /^\/api\/apps\/[^/]+\/app-logs\/log-user-in-app\/[^/]+$/.test(pathname)) {
    sendJson(res, 200, { ok: true });
    return;
  }

  // Generic API fallback to keep the cloned UI stable.
  sendJson(res, 200, {});
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Internal server error");
      return;
    }

    res.writeHead(200, { "Content-Type": contentType });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const requestUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const requestPath = decodeURIComponent(requestUrl.pathname);

  if (requestPath.startsWith("/api/")) {
    handleApiRequest(req, res, requestPath, requestUrl.searchParams).catch((error) => {
      console.error("API handler error:", error);
      sendJson(res, 500, { message: "Internal API error" });
    });
    return;
  }

  const normalizedPath = path.normalize(requestPath).replace(/^(\.\.[/\\])+/, "");
  let filePath = path.join(ROOT_DIR, normalizedPath);

  if (normalizedPath === "/" || normalizedPath === ".") {
    filePath = INDEX_PATH;
  }

  if (!filePath.startsWith(ROOT_DIR)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  fs.stat(filePath, (error, stats) => {
    if (!error && stats.isFile()) {
      sendFile(res, filePath);
      return;
    }

    // SPA fallback: let React Router handle deep links.
    sendFile(res, INDEX_PATH);
  });
});

server.listen(PORT, () => {
  console.log(`SD-WAN clone running at http://localhost:${PORT}`);
});
