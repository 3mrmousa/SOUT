import type { Server, Socket } from "socket.io";
import { db } from "../prisma/db";

export async function registerMessageHandlers(io: Server, socket: Socket) {
  const userId: string = socket.data.userId;

  try {
    const undelivered = await db.orm.public.Message.where((m) =>
      m.conversation.some((c) =>
        c.participants.some((p) => p.userId.eq(userId)),
      ),
    )
      .where((m) => m.senderId.neq(userId))
      .where((m) => m.status.eq("SENT"))
      .all();

    for (const msg of undelivered) {
      await db.orm.public.Message.where({ id: msg.id }).update({
        status: "DELIVERED",
      });
      io.to(`user:${msg.senderId}`).emit("message_delivered", {
        messageId: msg.id,
        conversationId: msg.conversationId,
        status: "DELIVERED",
      });
    }
  } catch (error) {
    console.error("Catch-up delivery error:", error);
  }

  socket.on("mark_as_read", async ({ conversationId, senderId }) => {
    try {
      await db.orm.public.Message.where({ conversationId, senderId })
        .where((m) => m.status.neq("READ"))
        .update({ status: "READ" });

      io.to(`user:${senderId}`).emit("messages_read", {
        conversationId,
        readBy: userId,
        status: "READ",
      });
    } catch (error) {
      console.error("Error marking messages as read:", error);
    }
  });

  socket.on("typing", ({ conversationId, recipientId }) => {
    io.to(`user:${recipientId}`).emit("user_typing", {
      conversationId,
      userId,
      isTyping: true,
    });
  });

  socket.on("stop_typing", ({ conversationId, recipientId }) => {
    io.to(`user:${recipientId}`).emit("user_stop_typing", {
      conversationId,
      userId,
      isTyping: false,
    });
  });

  socket.on("recording", ({ conversationId, recipientId }) => {
    io.to(`user:${recipientId}`).emit("user_recording", {
      conversationId,
      userId,
      isRecording: true,
    });
  });

  socket.on("stop_recording", ({ conversationId, recipientId }) => {
    io.to(`user:${recipientId}`).emit("user_stop_recording", {
      conversationId,
      userId,
      isRecording: false,
    });
  });
}

