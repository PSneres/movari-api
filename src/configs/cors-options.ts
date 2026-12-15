import { getCorsOrigins } from "#env";

const corsOptions = { 
    origin: getCorsOrigins(), 
    credentials: true, 
    methods: ["GET", "POST", "PATCH", "DELETE"], 
    allowedHeaders: ["Content-Type", "Idempotency-Key"] 
}

export default corsOptions;