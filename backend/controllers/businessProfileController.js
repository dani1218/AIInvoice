import mongoose from "mongoose";
import BusinessProfile from "../models/businessProfileModel.js";

function getApiBase(req) {
  if (process.env.API_BASE_URL) {
    return process.env.API_BASE_URL.replace(/\/+$/, "");
  }
  const host = req.get("host");
  if (host) {
    return `${req.protocol}://${host}`;
  }
  return "http://localhost:4000";
}

function sanitizeMediaUrl(val) {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const s = String(val).trim();
  if (!s || s === "null" || s === "undefined" || s.startsWith("blob:")) {
    return null;
  }
  return s;
}

// file to url
function uploadedFilesToUrls(req) {
  const urls = {};
  if (!req.files) return urls;

  const base = getApiBase(req);
  const logoArr = req.files.logo || req.files.logoName || [];
  const stampArr = req.files.stamp || req.files.stampName || [];
  const sigArr = req.files.signature || req.files.signatureNameMeta || [];

  if (logoArr[0]) urls.logoUrl = `${base}/uploads/${logoArr[0].filename}`;
  if (stampArr[0]) urls.stampUrl = `${base}/uploads/${stampArr[0].filename}`;
  if (sigArr[0]) urls.signatureUrl = `${base}/uploads/${sigArr[0].filename}`;

  return urls;
}

// create (or upsert) a business profile
export async function createBusinessProfile(req, res) {
  try {
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const body = req.body || {};
    const fileUrls = uploadedFilesToUrls(req);

    // Prevent duplicate profiles per user: if one exists, update it instead
    const existing = await BusinessProfile.findOne({ owner: userId }).sort({
      updatedAt: -1,
    });

    if (existing) {
      const update = {};
      if (body.businessName !== undefined) update.businessName = body.businessName;
      if (body.email !== undefined) update.email = body.email;
      if (body.address !== undefined) update.address = body.address;
      if (body.phone !== undefined) update.phone = body.phone;
      if (body.taxId !== undefined) update.taxId = body.taxId;
      else if (body.gst !== undefined) update.taxId = body.gst;

      if (fileUrls.logoUrl) update.logoUrl = fileUrls.logoUrl;
      else if (body.logoUrl !== undefined) update.logoUrl = sanitizeMediaUrl(body.logoUrl);

      if (fileUrls.stampUrl) update.stampUrl = fileUrls.stampUrl;
      else if (body.stampUrl !== undefined) update.stampUrl = sanitizeMediaUrl(body.stampUrl);

      if (fileUrls.signatureUrl) update.signatureUrl = fileUrls.signatureUrl;
      else if (body.signatureUrl !== undefined) update.signatureUrl = sanitizeMediaUrl(body.signatureUrl);

      if (body.signatureOwnerName !== undefined) update.signatureOwnerName = body.signatureOwnerName;
      if (body.signatureOwnerTitle !== undefined) update.signatureOwnerTitle = body.signatureOwnerTitle;
      if (body.defaultTaxPercent !== undefined) update.defaultTaxPercent = Number(body.defaultTaxPercent);

      const updated = await BusinessProfile.findByIdAndUpdate(
        existing._id,
        update,
        { new: true, runValidators: true }
      );

      return res.status(200).json({
        success: true,
        data: updated,
        message: "Business Profile Updated",
      });
    }

    const profile = new BusinessProfile({
      owner: userId,
      businessName: body.businessName || "ABC Solutions",
      email: body.email || "",
      address: body.address || "",
      phone: body.phone || "",
      taxId: body.taxId || body.gst || "", // Support legacy GST field
      logoUrl: fileUrls.logoUrl ?? sanitizeMediaUrl(body.logoUrl) ?? null,
      stampUrl: fileUrls.stampUrl ?? sanitizeMediaUrl(body.stampUrl) ?? null,
      signatureUrl:
        fileUrls.signatureUrl ?? sanitizeMediaUrl(body.signatureUrl) ?? null,
      signatureOwnerName: body.signatureOwnerName || "",
      signatureOwnerTitle: body.signatureOwnerTitle || "",
      defaultTaxPercent:
        body.defaultTaxPercent !== undefined ? Number(body.defaultTaxPercent) : 0,
    });

    const saved = await profile.save();
    return res.status(201).json({
      success: true,
      data: saved,
      message: "Business Profile Created",
    });
  } catch (err) {
    console.error("CreateBusiness Profile error:", err);
    return res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
}

// to update business profile
export async function updateBusinessProfile(req, res) {
  try {
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid business profile id",
      });
    }

    const body = req.body || {};
    const fileUrls = uploadedFilesToUrls(req);

    const existing = await BusinessProfile.findById(id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Business profile not found",
      });
    }

    if (existing.owner.toString() !== userId) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: Not your profile.",
      });
    }

    const update = {};
    if (body.businessName !== undefined) update.businessName = body.businessName;
    if (body.email !== undefined) update.email = body.email;
    if (body.address !== undefined) update.address = body.address;
    if (body.phone !== undefined) update.phone = body.phone;
    if (body.taxId !== undefined) update.taxId = body.taxId;
    else if (body.gst !== undefined) update.taxId = body.gst; // Support legacy GST field

    if (fileUrls.logoUrl) update.logoUrl = fileUrls.logoUrl;
    else if (body.logoUrl !== undefined) update.logoUrl = sanitizeMediaUrl(body.logoUrl);

    if (fileUrls.stampUrl) update.stampUrl = fileUrls.stampUrl;
    else if (body.stampUrl !== undefined) update.stampUrl = sanitizeMediaUrl(body.stampUrl);

    if (fileUrls.signatureUrl) update.signatureUrl = fileUrls.signatureUrl;
    else if (body.signatureUrl !== undefined) update.signatureUrl = sanitizeMediaUrl(body.signatureUrl);

    if (body.signatureOwnerName !== undefined) update.signatureOwnerName = body.signatureOwnerName;
    if (body.signatureOwnerTitle !== undefined) update.signatureOwnerTitle = body.signatureOwnerTitle;
    if (body.defaultTaxPercent !== undefined) update.defaultTaxPercent = Number(body.defaultTaxPercent);

    const updated = await BusinessProfile.findByIdAndUpdate(id, update, {
      new: true,
      runValidators: true,
    });

    return res.status(200).json({
      success: true,
      data: updated,
      message: "Profile updated",
    });
  } catch (err) {
    console.error("UpdateBusiness Profile error:", err);
    return res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
}

// to get mybusiness profile
export async function getMyBusinessProfile(req, res) {
  try {
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const profile = await BusinessProfile.findOne({ owner: userId })
      .sort({ updatedAt: -1 })
      .lean();

    if (!profile) {
      return res.status(200).json({
        success: true,
        data: null,
      });
    }

    profile.logoUrl = sanitizeMediaUrl(profile.logoUrl);
    profile.stampUrl = sanitizeMediaUrl(profile.stampUrl);
    profile.signatureUrl = sanitizeMediaUrl(profile.signatureUrl);

    return res.status(200).json({
      success: true,
      data: profile,
    });
  } catch (err) {
    console.error("GetMyBusiness Profile error:", err);
    return res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
}