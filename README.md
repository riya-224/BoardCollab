# BoardCollab – Real-Time Collaborative Whiteboard

BoardCollab is a full-stack collaborative whiteboard application that allows multiple users to work together on a shared canvas in real time. Users can draw, create shapes, add text, move elements, and collaborate through shared rooms.

The application is built using the MERN stack, Socket.IO, and Konva.js, with a focus on real-time synchronization, persistence, and handling concurrent editing operations.

## Features

### Authentication and Rooms
- User registration and login using JWT authentication.
- Create and join public and private whiteboard rooms.
- Room access validation.

### Whiteboard Tools
- Freehand drawing using a pen tool.
- Create rectangles and circles.
- Add text to the canvas.
- Select, move, and erase elements.
- Undo and redo local user actions.
- Clear the canvas.
- Export the whiteboard as a PNG image.

### Real-Time Collaboration
- Real-time updates using Socket.IO.
- Drawing and editing events broadcast to other room participants.
- Live synchronization of element creation, movement, updates, and deletion.
- Connection status and participant information.

### Data Persistence
- Store whiteboard sessions and elements in MongoDB.
- Restore saved canvas content when reconnecting or refreshing.
- Batch-save newly created elements to reduce frequent database writes.

### Concurrent Editing
- Logical clock and actor metadata for update ordering.
- Operation IDs to identify and prevent duplicate movement operations.
- Lightweight conflict-handling logic for concurrent element movement.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React, Vite, JavaScript |
| Canvas Rendering | Konva.js, React Konva |
| Backend | Node.js, Express.js |
| Real-Time Communication | Socket.IO |
| Database | MongoDB, Mongoose |
| Authentication | JSON Web Tokens (JWT), bcryptjs |
| Styling | CSS |

## System Architecture

```mermaid
flowchart TD
    A[User 1 - React + Konva] <-->|Socket.IO| C[Node.js + Express Server]
    B[User 2 - React + Konva] <-->|Socket.IO| C
    D[User N - React + Konva] <-->|Socket.IO| C

    C --> E[JWT Authentication]
    C --> F[Room Management]
    C --> G[Real-Time Event Handling]
    G --> H[Conflict Handling]
    G --> I[Batch Persistence]
    I --> J[(MongoDB)]
    F <--> J
```

## Project Structure

```text
BoardCollab/
│
├── client/
│   ├── public/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── App.jsx
│   │   └── Whiteboard.jsx
│   ├── package.json
│   └── vite.config.js
│
├── server/
│   ├── config/
│   ├── middleware/
│   ├── models/
│   ├── routes/
│   ├── server.js
│   ├── test-concurrency.js
│   └── package.json
│
└── .gitignore
```

## Installation and Setup

### Prerequisites

- Node.js and npm
- MongoDB instance (local MongoDB or MongoDB Atlas)
- Git

### 1. Clone the Repository

```bash
git clone https://github.com/riya-224/BoardCollab.git
cd BoardCollab
```

### 2. Set Up the Backend

```bash
cd server
npm install
```

Create a `.env` file inside the `server` folder.

Configure the following environment variables:

```env
PORT=5000
JWT_SECRET=your_secure_jwt_secret
```

Also add your MongoDB connection-string variable using the exact variable name referenced in `server/config/db.js`.
MONGO_URI=your_mongodb_connection_string

Do not commit your `.env` file or expose database credentials.

Start the backend:

```bash
npm run dev
```

The server runs on:

```text
http://localhost:5000
```

### 3. Set Up the Frontend

Open a new terminal:

```bash
cd client
npm install
npm run dev
```

Open the application in your browser:

```text
http://localhost:5173
```

Register an account, log in, and create or join a whiteboard room.

## Real-Time Event Flow

1. A user performs an action on the whiteboard.
2. The React frontend emits the corresponding Socket.IO event.
3. The backend validates the connected user and room membership.
4. The server processes the operation and broadcasts the update to other room participants.
5. The frontend updates the shared canvas.
6. New elements are queued for batch persistence in MongoDB.

New drawing elements are batch-saved using a time-based and event-count-based mechanism.

## Performance Testing

A custom Node.js concurrency testing script was created using `socket.io-client` to simulate multiple connected clients in the same room.

### 20-Client Concurrency Test

| Metric | Result |
|---|---:|
| Simulated clients | 20 |
| Drawing events sent | 20 |
| Expected broadcasts | 380 |
| Received broadcasts | 380 |
| Delivery rate | 100% |
| Average latency | 12.78 ms |
| 95th percentile latency | 21 ms |
| Maximum latency | 22 ms |

### Test Observations

- All expected drawing broadcasts were received.
- No event delivery failures were observed during this test.
- Average measured event delivery latency was 12.78 ms.
- Test drawings were removed after the test completed.
- All simulated clients disconnected successfully.

**Testing note:** These results represent a local synthetic test with 20 Socket.IO connections authenticated using the same user token. They are not production benchmarks or evidence of performance with 50+ users.

## Current Scope and Future Improvements

The current implementation demonstrates core collaborative whiteboard functionality and a successful 20-client synchronization test.

Potential future improvements include:

- Redis Socket.IO adapter for multi-instance horizontal scaling.
- Larger-scale load testing with 50+ concurrent users.
- Performance optimization for canvases containing thousands of elements.
- Automated API and frontend tests with coverage reporting.
- Docker-based development setup.
- Offline collaboration and recovery support.

## Author

**Riya Mahatekar**

GitHub: [@riya-224](https://github.com/riya-224)

Project Repository: [BoardCollab](https://github.com/riya-224/BoardCollab)
