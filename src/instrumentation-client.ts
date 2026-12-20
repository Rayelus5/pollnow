import { initBotId } from "botid/client/core";

// Protección anti-bots en los formularios de acceso (server actions de /register y /login)
initBotId({
    protect: [
        { path: "/register", method: "POST" },
        { path: "/login", method: "POST" },
    ],
});
