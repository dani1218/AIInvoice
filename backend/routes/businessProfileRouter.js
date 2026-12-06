import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

import { requireAuth } from '../middleware/requireAuth.js';
import { createBusinessProfile, getMyBusinessProfile, updateBusinessProfile } from '../controllers/businessProfileController.js';

const businessProfileRouter = express.Router();

businessProfileRouter.use(requireAuth);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = path.resolve(__dirname, "..", "uploads");
fs.mkdirSync(uploadsDir, { recursive: true });

// multer setup
const storage = multer.diskStorage({
    destination: (req, file, cb) =>{
        fs.mkdirSync(uploadsDir, { recursive: true });
        cb(null, uploadsDir);
    },
    filename:(req, file, cb)=>{
       const unique = Date.now() + "-" + Math.round(Math.random() * 1e9);
       const ext = path.extname(file.originalname);
       cb(null, `business-${unique}${ext}`);
    },
    
});

const upload = multer({storage});

const uploadFields = upload.fields([
    {name: "logo", maxCount:1},
    {name: "stamp", maxCount:1},
    {name: "signature", maxCount:1},
    {name: "logoName", maxCount:1},
    {name: "stampName", maxCount:1},
    {name: "signatureNameMeta", maxCount:1},
]);

// create
businessProfileRouter.post(
    "/",
    uploadFields,
    createBusinessProfile
);

// to update
businessProfileRouter.put(
    "/:id",
    uploadFields,
    updateBusinessProfile
);

businessProfileRouter.get("/me", getMyBusinessProfile);

export default businessProfileRouter;