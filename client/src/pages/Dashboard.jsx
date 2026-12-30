
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, LogOut, Users } from "lucide-react";
import "../Auth.css";

function Dashboard() {
  const navigate = useNavigate();

  const user = JSON.parse(
    sessionStorage.getItem("user") || "{}"
  );

  const token = sessionStorage.getItem("token");

  const [roomId, setRoomId] = useState("");
  const [joinError, setJoinError] = useState("");
  const [createError, setCreateError] = useState("");
  const [loading, setLoading] = useState(false);

  const createRoom = async () => {
    setCreateError("");
    setLoading(true);

    try {
      const response = await fetch(
        "http://localhost:5000/api/rooms",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ isPublic: true }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Could not create room.");
      }

      navigate(`/board/${data.room.roomId}`);
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const joinRoom = async (e) => {
    e.preventDefault();
    setJoinError("");

    const enteredRoomId = roomId.trim();

    if (!enteredRoomId) {
      setJoinError("Please enter a room ID.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch(
        `http://localhost:5000/api/rooms/${encodeURIComponent(enteredRoomId)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Could not join room.");
      }

      navigate(`/board/${data.room.roomId}`);
    } catch (err) {
      setJoinError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const logout = () => {
    sessionStorage.removeItem("token");
    sessionStorage.removeItem("user");
    navigate("/login");
  };

  return (
    <div className="dashboard-page">
      <header className="dashboard-nav">
        <div className="auth-brand">
          <span className="auth-logo">B</span>
          BoardCollab
        </div>

        <div className="dashboard-user">
          <span>{user.name || "User"}</span>

          <button onClick={logout} className="logout-btn">
            <LogOut size={17} />
            Logout
          </button>
        </div>
      </header>

      <main className="dashboard-content">
        <span className="dashboard-tag">YOUR WORKSPACE</span>

        <h1>Bring your ideas to life.</h1>

        <p className="dashboard-description">
          Create a collaborative whiteboard or join your team's
          existing workspace.
        </p>

        <div className="dashboard-cards">
          {/* CREATE A BOARD */}
          <div className="dashboard-card">
            <div className="dashboard-icon">
              <Plus size={26} />
            </div>

            <h2>Create a board</h2>

            <p>
              Start with a fresh canvas and invite others
              to collaborate.
            </p>

            <button
              className="auth-submit"
              onClick={createRoom}
              disabled={loading}
            >
              {loading ? "Creating..." : "Create new board"}
            </button>

            {createError && (
              <p className="auth-error dashboard-inline-error" role="alert">
                {createError}
              </p>
            )}
          </div>

          {/* JOIN A BOARD */}
          <div className="dashboard-card">
            <div className="dashboard-icon">
              <Users size={26} />
            </div>

            <h2>Join a board</h2>

            <p>
              Enter the room ID shared by your collaborator.
            </p>

            <form onSubmit={joinRoom}>
              <input
                type="text"
                placeholder="Enter room ID"
                value={roomId}
                aria-label="Room ID"
                aria-invalid={Boolean(joinError)}
                aria-describedby={
                  joinError ? "join-room-error" : undefined
                }
                onChange={(e) => {
                  setRoomId(e.target.value);
                  setJoinError("");
                }}
              />

              <button
                type="submit"
                className="auth-submit"
                disabled={loading}
              >
                {loading ? "Joining..." : "Join board"}
              </button>
            </form>

            {joinError && (
              <p
                id="join-room-error"
                className="auth-error dashboard-inline-error"
                role="alert"
              >
                {joinError}
              </p>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default Dashboard;
