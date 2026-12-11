import http from "http";
import { Server, Socket } from "socket.io";
import jwt from "jsonwebtoken";
import { parseCookie } from "cookie";
import { db } from "../prisma/db";
import type { JWTPayload } from "../types/types";
import { registerMessageHandlers } from "./message.socket";
import { registerWebRTCHandlers } from "./webrtc.socket";

const onlineUsers = new Map<string, Set<string>>();

export function isUserOnline(userId: string) {
  return onlineUsers.has(userId) && onlineUsers.get(userId)?.size;
}

export function getOnlineUserIds(): string[] {
  return Array.from(onlineUsers.keys());
}

let io: Server | null = null;

export function initSocket(httpServer: http.Server): Server {
  const ioServer = new Server(httpServer, {
    cors: {
      origin: [
        process.env.CLIENT_URL ?? "http://localhost:5001",
        process.env.MOBILE_URL ?? "http://localhost",
      ],
      credentials: true,
    },
  });
  io = ioServer;

  // Cookie + JWT + tokenVersion handshake auth
  ioServer.use(async (socket: Socket, next) => {
    try {
      const cookies = parseCookie(socket.handshake.headers.cookie || "");
      const token = cookies.access_token;

      if (!token) {
        return next(new Error("Authentication error: No token provided"));
      }

      const decoded = jwt.verify(
        token,
        process.env.JWT_SECRET || "",
      ) as JWTPayload;

      if (!decoded.userId || !decoded.username) {
        return next(new Error("Authentication error: Invalid token payload"));
      }

      const user = await db.orm.public.User.first({
        id: decoded.userId,
        username: decoded.username,
      });

      if (!user) {
        return next(new Error("Authentication error: User not found"));
      }

      if (decoded.tokenVersion !== user.tokenVersion) {
        return next(new Error("Authentication error: Session revoked"));
      }

      socket.data.user = user;
      socket.data.userId = user.id;
      next();
    } catch (error) {
      console.error("WebSocket authentication error:", error);
      return next(new Error("Authentication error: Unauthorized"));
    }
  });

  ioServer.on("connection", async (socket: Socket) => {
    const userId: string = socket.data.userId;

    // Multi-session tracking
    if (!onlineUsers.has(userId)) {
      onlineUsers.set(userId, new Set());
    }
    onlineUsers.get(userId)!.add(socket.id);

    socket.join(`user:${userId}`);
    socket.emit("get_online_users", getOnlineUserIds());
    socket.broadcast.emit("user_online", { userId });

    socket.on("get_online_users", () => {
      socket.emit("get_online_users", getOnlineUserIds());
    });

    socket.on("ping", (callback) => {
      if (typeof callback === "function") callback();
    });

    // socket handlers
    await registerMessageHandlers(ioServer, socket);
    registerWebRTCHandlers(ioServer, socket);

    socket.on("disconnect", () => {
      const userSockets = onlineUsers.get(userId);
      if (userSockets) {
        userSockets.delete(socket.id);
        if (userSockets.size === 0) {
          onlineUsers.delete(userId);
          ioServer.emit("user_offline", { userId });
        }
      }
    });
  });

  return ioServer;
}

export function getIO(): Server {
  if (!io) throw new Error("Socket.io not initialized!");
  return io;
}

export function forceLogoutAllSessions(userId: string) {
  if (!io) return;
  const room = `user:${userId}`;

  io.to(room).emit("force_logout");

  setTimeout(() => {
    io?.in(room).disconnectSockets(true);
  }, 100);
}

