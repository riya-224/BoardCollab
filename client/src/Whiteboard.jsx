
import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { io } from "socket.io-client";

import {
  Stage,
  Layer,
  Line,
  Rect,
  Circle as KonvaCircle,
  Text as KonvaText,
} from "react-konva";

import {
  MousePointer2,
  Pencil,
  Square,
  Circle,
  Type,
  Eraser,
  Undo2,
  Redo2,
  Download,
  Trash2,
  Share2,
  Check,
} from "lucide-react";

import "./App.css";

const API_URL = "http://localhost:5000";

const COLORS = [
  "#202124",
  "#EF4444",
  "#F59E0B",
  "#16A34A",
  "#2563EB",
  "#9333EA",
  "#EC4899",
];

function Whiteboard() {
  const { roomId } = useParams();
  const navigate = useNavigate();

  // User information
  const savedUser = sessionStorage.getItem("user");
  const user = savedUser ? JSON.parse(savedUser) : {};

  // Socket connection
  const socketRef = useRef(null);
  const appliedMoveOperationsRef = useRef(new Set());
  // Conflict resolution: Lamport logical clock
const logicalClockRef = useRef(0);

const createOperationMetadata = () => {
  logicalClockRef.current = Math.max(
    logicalClockRef.current + 1,
    Date.now()
  );

  return {
    clock: logicalClockRef.current,
    actorId: socketRef.current?.id || "",
  };
};

  const [roomReady, setRoomReady] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState("Connecting...");
  const [participantCount, setParticipantCount] = useState(1);
  const [roomError, setRoomError] = useState("");

  // Drawing settings
  const [activeTool, setActiveTool] = useState("pen");
  const [color, setColor] = useState("#202124");
  const [strokeWidth, setStrokeWidth] = useState(4);

  // Canvas state
  const [elements, setElements] = useState([]);
  const [draft, setDraft] = useState(null);
  const [isDrawing, setIsDrawing] = useState(false);

  // Per-user action history
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);

  // References
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const draftRef = useRef(null);

  // Responsive canvas dimensions
  const [stageSize, setStageSize] = useState({
    width: 900,
    height: 600,
  });

  // --------------------------------------------------
  // 1. RESPONSIVE CANVAS
  // --------------------------------------------------

  useEffect(() => {
    const container = canvasRef.current;

    if (!container) return;

    const resizeCanvas = () => {
      setStageSize({
        width: Math.max(100, container.clientWidth),
        height: Math.max(100, container.clientHeight),
      });
    };

    const observer = new ResizeObserver(resizeCanvas);

    observer.observe(container);
    resizeCanvas();

    return () => observer.disconnect();
  }, []);

  // --------------------------------------------------
  // 2. SOCKET.IO CONNECTION
  // --------------------------------------------------

  useEffect(() => {
    const token = sessionStorage.getItem("token");

    if (!token) {
      navigate("/login", { replace: true });
      return;
    }

    setRoomReady(false);
    setRoomError("");
    setConnectionStatus("Connecting...");

    const socket = io(API_URL, {
      auth: { token },
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });
  
    socketRef.current = socket;

    // Connect and join the requested room
    socket.on("connect", () => {
      setConnectionStatus("Joining room...");

      socket.emit("join-room", { roomId }, (response) => {
        if (!response?.success) {
          setRoomReady(false);

          setRoomError(
            response?.message || "Unable to join this room."
          );

          setConnectionStatus("Room unavailable");
          return;
        }

        // Load previously saved canvas elements
        setElements(response.elements || []);

        setParticipantCount(
          response.participantCount || 1
        );

        setRoomError("");
        setRoomReady(true);
        setConnectionStatus("Connected");
      });
    });

    socket.on("connect_error", (error) => {
      console.error("Socket connection error:", error.message);

      setRoomReady(false);
      setConnectionStatus("Connection error");
      setRoomError(error.message);
    });

    socket.on("disconnect", () => {
      setRoomReady(false);
      setConnectionStatus("Disconnected");
    });

    // A new user joins
    socket.on("user-joined", () => {
      setParticipantCount((previous) => previous + 1);
    });

    // Receive drawings from other users
    socket.on("element-created", (element) => {
      setElements((previous) => {
        const alreadyExists = previous.some(
          (item) => item.id === element.id
        );

        if (alreadyExists) return previous;

        return [...previous, element];
      });
    });

    // Receive updated objects
    socket.on("element-updated", (updatedElement) => {
      setElements((previous) =>
        previous.map((element) =>
          element.id === updatedElement.id
            ? updatedElement
            : element
        )
      );
    });
    // Apply movement operations received from collaborators
socket.on("element-moved", ({ elementId, dx, dy, operationId }) => {
  if (appliedMoveOperationsRef.current.has(operationId)) {
    return;
  }

  appliedMoveOperationsRef.current.add(operationId);

  setElements((previous) =>
    previous.map((element) => {
      if (element.id !== elementId) return element;

      if (element.type === "stroke") {
        return {
          ...element,
          points: element.points.map((value, index) =>
            value + (index % 2 === 0 ? dx : dy)
          ),
        };
      }

      return {
        ...element,
        x: element.x + dx,
        y: element.y + dy,
      };
    })
  );
});
    // Receive deleted objects
    socket.on("element-deleted", ({ elementId }) => {
      setElements((previous) =>
        previous.filter(
          (element) => element.id !== elementId
        )
      );
    });

    // Receive canvas clear event
    socket.on("canvas-cleared", () => {
      setElements([]);
      setUndoStack([]);
      setRedoStack([]);
    });

    socket.connect();

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [roomId, navigate]);

  // --------------------------------------------------
  // 3. SEND EVENTS TO THE BACKEND
  // --------------------------------------------------

  const emitRoomEvent = (eventName, payload = {}) => {
    return new Promise((resolve) => {
      const socket = socketRef.current;

      if (!roomReady || !socket?.connected) {
        console.warn("Socket is not ready:", eventName);
        resolve(false);
        return;
      }

      socket.timeout(5000).emit(
        eventName,
        { roomId, ...payload },
        (error, response) => {
          if (error || !response?.success) {
            console.error(
              `${eventName} failed:`,
              response?.message || "Server did not acknowledge the event."
            );

            resolve(false);
            return;
          }

          resolve(true);
        }
      );
    });
  };

  // --------------------------------------------------
  // 4. ACTION HISTORY
  // --------------------------------------------------

  const recordAction = (action) => {
    setUndoStack((previous) => [
      ...previous,
      action,
    ].slice(-100));

    setRedoStack([]);
  };

  // --------------------------------------------------
  // 5. ADD A NEW ELEMENT
  // --------------------------------------------------

  const commitElement = (element) => {
    if (!roomReady) return;

    recordAction({
      type: "create",
      element,
    });

    setElements((previous) => [
      ...previous,
      element,
    ]);

    emitRoomEvent("draw-element", {
      element,
    });
  };

  // --------------------------------------------------
  // 6. START DRAWING
  // --------------------------------------------------

  const handlePointerDown = (e) => {
    if (!roomReady) return;

    if (
      activeTool === "select" ||
      activeTool === "eraser"
    ) {
      return;
    }

    const stage = e.target.getStage();
    const pointer = stage.getPointerPosition();

    if (!pointer) return;

    // Text tool
    if (activeTool === "text") {
      const value = window.prompt("Enter your text:");

      if (value?.trim()) {
        commitElement({
          id: crypto.randomUUID(),
          type: "text",
          x: pointer.x,
          y: pointer.y,
          text: value.trim(),
          color,
          fontSize: 22,
        });
      }

      return;
    }

    let newElement;

    // Freehand drawing
    if (activeTool === "pen") {
      newElement = {
        id: crypto.randomUUID(),
        type: "stroke",
        points: [pointer.x, pointer.y],
        color,
        strokeWidth,
      };
    }

    // Rectangle
    if (activeTool === "rectangle") {
      newElement = {
        id: crypto.randomUUID(),
        type: "rectangle",
        startX: pointer.x,
        startY: pointer.y,
        x: pointer.x,
        y: pointer.y,
        width: 0,
        height: 0,
        color,
        strokeWidth,
      };
    }

    // Circle
    if (activeTool === "circle") {
      newElement = {
        id: crypto.randomUUID(),
        type: "circle",
        x: pointer.x,
        y: pointer.y,
        radius: 0,
        color,
        strokeWidth,
      };
    }

    if (newElement) {
      draftRef.current = newElement;
      setDraft(newElement);
      setIsDrawing(true);
    }
  };

  // --------------------------------------------------
  // 7. UPDATE DRAWING WHILE MOVING
  // --------------------------------------------------

  const handlePointerMove = (e) => {
    if (!roomReady || !isDrawing || !draftRef.current) {
      return;
    }

    const stage = e.target.getStage();
    const pointer = stage.getPointerPosition();

    if (!pointer) return;

    const current = draftRef.current;
    let updated;

    if (current.type === "stroke") {
      updated = {
        ...current,
        points: [
          ...current.points,
          pointer.x,
          pointer.y,
        ],
      };
    }

    if (current.type === "rectangle") {
      updated = {
        ...current,
        x: Math.min(current.startX, pointer.x),
        y: Math.min(current.startY, pointer.y),
        width: Math.abs(pointer.x - current.startX),
        height: Math.abs(pointer.y - current.startY),
      };
    }

    if (current.type === "circle") {
      updated = {
        ...current,
        radius: Math.sqrt(
          Math.pow(pointer.x - current.x, 2) +
          Math.pow(pointer.y - current.y, 2)
        ),
      };
    }

    if (updated) {
      draftRef.current = updated;
      setDraft(updated);
    }
  };

  // --------------------------------------------------
  // 8. FINISH DRAWING AND SYNCHRONIZE
  // --------------------------------------------------

  const handlePointerUp = () => {
    if (!draftRef.current) return;

    const finishedElement = draftRef.current;

    recordAction({
      type: "create",
      element: finishedElement,
    });

    setElements((previous) => [
      ...previous,
      finishedElement,
    ]);

    emitRoomEvent("draw-element", {
      element: finishedElement,
    });

    draftRef.current = null;
    setDraft(null);
    setIsDrawing(false);
  };

  // --------------------------------------------------
  // 9. UNDO
  // --------------------------------------------------

  const handleUndo = async () => {
    if (!roomReady || undoStack.length === 0) return;

    const action = undoStack[undoStack.length - 1];

    setUndoStack((previous) => previous.slice(0, -1));

    setRedoStack((previous) => [
      ...previous,
      action,
    ]);

    if (action.type === "create") {
      setElements((previous) =>
        previous.filter(
          (item) => item.id !== action.element.id
        )
      );

      await emitRoomEvent("element-deleted", {
        elementId: action.element.id,
      });
    }

    if (action.type === "delete") {
      setElements((previous) =>
        previous.some((item) => item.id === action.element.id)
          ? previous
          : [...previous, action.element]
      );

      await emitRoomEvent("draw-element", {
        element: action.element,
      });
    }

    if (action.type === "update") {
      setElements((previous) =>
        previous.map((item) =>
          item.id === action.before.id
            ? action.before
            : item
        )
      );

      await emitRoomEvent("update-element", {
        element: action.before,
      });
    }

    if (action.type === "move") {
  setElements((previous) =>
    previous.map((item) => {
      if (item.id !== action.elementId) return item;

      if (item.type === "stroke") {
        return {
          ...item,
          points: item.points.map((value, index) =>
            value + (index % 2 === 0 ? -action.dx : -action.dy)
          ),
        };
      }

      return {
        ...item,
        x: item.x - action.dx,
        y: item.y - action.dy,
      };
    })
  );

  await emitRoomEvent("move-element", {
    elementId: action.elementId,
    dx: -action.dx,
    dy: -action.dy,
    operationId: crypto.randomUUID(),
  });
}

    if (action.type === "clear") {
      setElements(action.elements);

      await emitRoomEvent("clear-canvas", {});

      // Restore the deleted elements in their original order
      for (const element of action.elements) {
        await emitRoomEvent("draw-element", {
          element,
        });
      }
    }
  };

  // --------------------------------------------------
  // 10. REDO
  // --------------------------------------------------

  const handleRedo = async () => {
    if (!roomReady || redoStack.length === 0) return;

    const action = redoStack[redoStack.length - 1];

    setRedoStack((previous) => previous.slice(0, -1));
    setUndoStack((previous) => [...previous, action]);

    if (action.type === "create") {
      setElements((previous) =>
        previous.some((item) => item.id === action.element.id)
          ? previous
          : [...previous, action.element]
      );

      await emitRoomEvent("draw-element", { element: action.element });
    }

    if (action.type === "delete") {
      setElements((previous) =>
        previous.filter((item) => item.id !== action.element.id)
      );

      await emitRoomEvent("element-deleted", {
        elementId: action.element.id,
      });
    }

    if (action.type === "update") {
      setElements((previous) =>
        previous.map((item) =>
          item.id === action.after.id ? action.after : item
        )
      );

      await emitRoomEvent("update-element", { element: action.after });
    }

    if (action.type === "move") {
      setElements((previous) =>
        previous.map((item) => {
          if (item.id !== action.elementId) return item;

          if (item.type === "stroke") {
            return {
              ...item,
              points: item.points.map((value, index) =>
                value + (index % 2 === 0 ? action.dx : action.dy)
              ),
            };
          }

          return {
            ...item,
            x: item.x + action.dx,
            y: item.y + action.dy,
          };
        })
      );

      await emitRoomEvent("move-element", {
        elementId: action.elementId,
        dx: action.dx,
        dy: action.dy,
        operationId: crypto.randomUUID(),
      });
    }

    if (action.type === "clear") {
      setElements([]);
      await emitRoomEvent("clear-canvas", {});
    }
  };

  // --------------------------------------------------
  // 11. ERASE OBJECT
  // --------------------------------------------------

  const handleErase = (id) => {
    if (!roomReady) return;

    const element = elements.find(
      (item) => item.id === id
    );

    if (!element) return;

    recordAction({
      type: "delete",
      element,
    });

    setElements((previous) =>
      previous.filter((item) => item.id !== id)
    );

    emitRoomEvent("element-deleted", {
      elementId: id,
    });
  };

  // --------------------------------------------------
  // 12. MOVE OBJECTS
  // --------------------------------------------------

  const handleDragEnd = (element, e) => {
    if (!roomReady) return;

    const node = e.target;
    let dx;
    let dy;

    if (element.type === "stroke") {
      dx = node.x();
      dy = node.y();
      node.position({ x: 0, y: 0 });
    } else {
      dx = node.x() - element.x;
      dy = node.y() - element.y;
    }

    if (dx === 0 && dy === 0) return;

    const updatedElement =
      element.type === "stroke"
        ? {
            ...element,
            points: element.points.map((value, index) =>
              value + (index % 2 === 0 ? dx : dy)
            ),
          }
        : {
            ...element,
            x: element.x + dx,
            y: element.y + dy,
          };

    recordAction({
      type: "move",
      elementId: element.id,
      dx,
      dy,
      before: element,
      after: updatedElement,
    });

    // Apply the delta to the latest local state.
    setElements((previous) =>
      previous.map((item) => {
        if (item.id !== element.id) return item;

        if (item.type === "stroke") {
          return {
            ...item,
            points: item.points.map((value, index) =>
              value + (index % 2 === 0 ? dx : dy)
            ),
          };
        }

        return {
          ...item,
          x: item.x + dx,
          y: item.y + dy,
        };
      })
    );

    emitRoomEvent("move-element", {
      elementId: element.id,
      dx,
      dy,
      operationId: crypto.randomUUID(),
    });
  };

  // --------------------------------------------------
  // 13. RENDER CANVAS ELEMENTS
  // --------------------------------------------------

  const renderElement = (element) => {
    const commonProps = {
      
      draggable:
        activeTool === "select" && roomReady,

      onDragEnd: (e) =>
        handleDragEnd(element, e),

      onClick: (e) => {
        if (activeTool === "eraser") {
          e.cancelBubble = true;
          handleErase(element.id);
        }
      },

      onTap: (e) => {
        if (activeTool === "eraser") {
          e.cancelBubble = true;
          handleErase(element.id);
        }
      },
    };

    if (element.type === "stroke") {
      return (
        <Line
          key={element.id}
          {...commonProps}
          points={element.points}
          stroke={element.color}
          strokeWidth={element.strokeWidth}
          lineCap="round"
          lineJoin="round"
          hitStrokeWidth={Math.max(
            element.strokeWidth + 10,
            15
          )}
        />
      );
    }

    if (element.type === "rectangle") {
      return (
        <Rect
          key={element.id}
          {...commonProps}
          x={element.x}
          y={element.y}
          width={element.width}
          height={element.height}
          stroke={element.color}
          strokeWidth={element.strokeWidth}
          fill="rgba(37, 99, 235, 0.04)"
        />
      );
    }

    if (element.type === "circle") {
      return (
        <KonvaCircle
          key={element.id}
          {...commonProps}
          x={element.x}
          y={element.y}
          radius={element.radius}
          stroke={element.color}
          strokeWidth={element.strokeWidth}
          fill="rgba(37, 99, 235, 0.04)"
        />
      );
    }

    if (element.type === "text") {
      return (
        <KonvaText
          key={element.id}
          {...commonProps}
          x={element.x}
          y={element.y}
          text={element.text}
          fontSize={element.fontSize}
          fill={element.color}
          fontFamily="Arial"
        />
      );
    }

    return null;
  };

  // --------------------------------------------------
  // 14. EXPORT WHITEBOARD
  // --------------------------------------------------

  const exportPNG = () => {
    const stage = stageRef.current;

    if (!stage) return;

    const imageURL = stage.toDataURL({
      pixelRatio: 2,
    });

    const link = document.createElement("a");

    link.download = `BoardCollab-${roomId}.png`;
    link.href = imageURL;
    link.click();
  };

  // --------------------------------------------------
  // 15. CLEAR CANVAS
  // --------------------------------------------------

  const clearCanvas = () => {
    if (!roomReady || elements.length === 0) return;

    if (!window.confirm("Clear the entire whiteboard?")) {
      return;
    }

    recordAction({
      type: "clear",
      elements: [...elements],
    });

    setElements([]);

    emitRoomEvent("clear-canvas", {});
  };

  // --------------------------------------------------
  // 16. SHARE ROOM
  // --------------------------------------------------

  const shareBoard = async () => {
    const shareURL =
      `${window.location.origin}${window.location.pathname}`;

    try {
      await navigator.clipboard.writeText(shareURL);
      window.alert("Board link copied!");
    } catch {
      window.alert(`Share this board URL: ${shareURL}`);
    }
  };

  // --------------------------------------------------
  // 17. TOOLBAR
  // --------------------------------------------------

  const tools = [
    { id: "select", label: "Select", Icon: MousePointer2 },
    { id: "pen", label: "Pen", Icon: Pencil },
    { id: "rectangle", label: "Rectangle", Icon: Square },
    { id: "circle", label: "Circle", Icon: Circle },
    { id: "text", label: "Text", Icon: Type },
    { id: "eraser", label: "Eraser", Icon: Eraser },
  ];

  const visibleElements = draft
    ? [...elements, draft]
    : elements;

  // --------------------------------------------------
  // 18. USER INTERFACE
  // --------------------------------------------------

  return (
    <div className="app-shell">
      {/* TOP NAVIGATION */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">B</div>
          <span>BoardCollab</span>
        </div>

        <div className="board-title">
          <span
            className="live-dot"
            style={{
              background: roomReady ? "#22c55e" : "#f59e0b",
            }}
          />

          Board {roomId?.slice(0, 8)}

          <span className="demo-label">
            {connectionStatus}
          </span>
        </div>

        <div className="topbar-actions">
          <div className="user-stack">
            <div className="avatar">
              {user.name?.charAt(0)?.toUpperCase() || "U"}
            </div>

            <span>
              {participantCount} collaborators
            </span>
          </div>

          <button
            className="secondary-btn"
            onClick={shareBoard}
            disabled={!roomReady}
          >
            <Share2 size={16} />
            Share
          </button>

          <button
            className="primary-btn"
            onClick={exportPNG}
            disabled={!roomReady}
          >
            <Download size={16} />
            Export
          </button>
        </div>
      </header>

      {/* MAIN WORKSPACE */}
      <main className="workspace">
        {/* LEFT TOOLBAR */}
        <aside className="toolbar">
          <div className="tool-group">
            {tools.map(({ id, label, Icon }) => (
              <button
                key={id}
                className={`tool-btn ${
                  activeTool === id ? "active" : ""
                }`}
                title={label}
                onClick={() => setActiveTool(id)}
                disabled={!roomReady}
              >
                <Icon size={20} />
              </button>
            ))}
          </div>

          <div className="toolbar-divider"></div>

          <div className="tool-group">
            <button
              className="tool-btn"
              title="Undo"
              disabled={!roomReady || undoStack.length === 0}
              onClick={handleUndo}
            >
              <Undo2 size={20} />
            </button>

            <button
              className="tool-btn"
              title="Redo"
              disabled={!roomReady || redoStack.length === 0}
              onClick={handleRedo}
            >
              <Redo2 size={20} />
            </button>
          </div>

          <div className="toolbar-bottom">
            <button
              className="tool-btn danger-tool"
              title="Clear whiteboard"
              disabled={!roomReady}
              onClick={clearCanvas}
            >
              <Trash2 size={19} />
            </button>
          </div>
        </aside>

        {/* CANVAS AREA */}
        <section className="board-area">
          <div className="canvas-toolbar">
            <div className="canvas-heading">
              <h2>Whiteboard</h2>

              <span>
                {roomError ||
                  `Room: ${roomId} · ${connectionStatus}`}
              </span>
              {!roomReady && roomError && (
                <button
                  className="secondary-btn"
                  onClick={() => navigate("/dashboard")}
                >
                  Back to Dashboard
                </button>
              )}
            </div>

            <div className="drawing-options">
              <div className="color-picker">
                {COLORS.map((swatch) => (
                  <button
                    key={swatch}
                    className={`color-swatch ${
                      color === swatch ? "selected" : ""
                    }`}
                    style={{ backgroundColor: swatch }}
                    onClick={() => setColor(swatch)}
                    title={swatch}
                  />
                ))}
              </div>

              <div className="stroke-control">
                <span>Size</span>

                <input
                  type="range"
                  min="1"
                  max="12"
                  value={strokeWidth}
                  onChange={(e) =>
                    setStrokeWidth(Number(e.target.value))
                  }
                />

                <span>{strokeWidth}px</span>
              </div>
            </div>
          </div>

          <div className="canvas-container">
            <div
              className="canvas-viewport"
              ref={canvasRef}
            >
              <Stage
                ref={stageRef}
                width={stageSize.width}
                height={stageSize.height}
                onMouseDown={handlePointerDown}
                onMouseMove={handlePointerMove}
                onMouseUp={handlePointerUp}
                onMouseLeave={handlePointerUp}
                onTouchStart={handlePointerDown}
                onTouchMove={handlePointerMove}
                onTouchEnd={handlePointerUp}
              >
                <Layer>
                  <Rect
                    x={0}
                    y={0}
                    width={stageSize.width}
                    height={stageSize.height}
                    fill="#FFFFFF"
                    listening={false}
                  />

                  {visibleElements.map(renderElement)}
                </Layer>
              </Stage>
            </div>
          </div>

          {/* FOOTER */}
          <footer className="canvas-footer">
            <div className="footer-left">
              <span className="saved-indicator">
                <Check size={13} />

                {roomReady
                  ? "Connected"
                  : connectionStatus}
              </span>

              <span>
                {elements.length} elements
              </span>
            </div>

            <span className="footer-right">
              Tool: {activeTool.toUpperCase()} · BoardCollab
            </span>
          </footer>
        </section>
      </main>
    </div>
  );
}

export default Whiteboard;
