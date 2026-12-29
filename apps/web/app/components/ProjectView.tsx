import { api, Project } from "../../lib/api";

interface ProjectViewProps {
  project: Project;
  token: string;
  onNotice: (msg: string) => void;
  onUpdate: () => void;
  children: React.ReactNode;
}

export function ProjectView({ children, project, token, onNotice, onUpdate }: ProjectViewProps) {
  async function handleCreateTask() {
    try {
      await api(`/api/projects/${project.id}/tasks`, token, {
        method: "POST",
        body: JSON.stringify({ title: "New task", priority: "MEDIUM" })
      });
      onUpdate();
    } catch (e) { onNotice(e instanceof Error ? e.message : "Could not create task"); }
  }

  async function handleDeleteProject() {
    if (!window.confirm("Delete project permanently?")) return;
    try {
      await api(`/api/projects/${project.id}`, token, { method: "DELETE" });
      onNotice("Project deleted");
      onUpdate();
    } catch (e) { onNotice(e instanceof Error ? e.message : "Could not delete project"); }
  }

  return (
    <div className="project-view">
      <div className="project-header">
        <h2>{project.name} <span className="project-key">{project.key ?? "TASK"}</span></h2>
        <p className="muted">Description: {project.description ?? "No description"}</p>
        <div>
          <button className="primary small-primary" onClick={handleCreateTask}>Create task</button>
          <button className="secondary" onClick={handleDeleteProject}>Delete project</button>
        </div>
      </div>

      {children}
    </div>
  );
}
