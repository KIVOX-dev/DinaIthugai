// Throwaway: real API on an in-memory MongoDB with sample data (no external services).
import { MongoMemoryServer } from "mongodb-memory-server";
import sharp from "sharp";

(async () => {
  const mongod = await MongoMemoryServer.create();
  Object.assign(process.env, { MONGODB_URI: mongod.getUri(), MONGODB_DB: "smoke", NODE_ENV: "development", APP_URL: "http://localhost:3300", FRONTEND_URL: "http://localhost:3300", B2_ENDPOINT: "", LOCAL_UPLOAD_DIR: process.argv[2], CRON_SECRET: "smoke" });
  const { connectDB } = await import("../../src/db");
  const { ensureIndexes, User, Category, NewsSource } = await import("../../src/models");
  const { hashPassword } = await import("../../src/auth/crypto");
  const { toPrincipal } = await import("../../src/services/auth");
  const { ingestExternal, newRunState } = await import("../../src/import/pipeline");
  const { seedDefaultSources } = await import("../../src/import/sources");
  const rep = await import("../../src/reporters/service");
  const { createPublicSubmission } = await import("../../src/submissions/service");
  await connectDB();
  await ensureIndexes();
  const mk = async (email: string, role: string, name: string) =>
    toPrincipal(await User.create({ name, email, normalizedEmail: email, phone: "+919876500000", address: { line1: "1", city: "Coimbatore", state: "TN", postalCode: "641001", country: "India" }, passwordHash: await hashPassword("Password123!"), role, emailVerifiedAt: new Date(), consentAt: new Date() }));
  const admin = await mk("admin@example.test", "admin", "Admin");
  const person = await mk("kavya@example.test", "contributor", "Kavya Raman");
  const cat = await Category.create({ slug: "coimbatore", name: { ta: "கோவை", en: "Coimbatore" } });
  await seedDefaultSources();
  const src = await NewsSource.findOne({ key: "dinamalar" }).lean();
  const ext = await ingestExternal(src as never, { url: "https://news.example.test/1", title: "கோவையில் புதிய பாலம் திறப்பு", paragraphs: ["கோவை: புதிய பாலம் இன்று திறக்கப்பட்டது.", "அமைச்சர் விழாவில் பங்கேற்றார்."], categoryId: cat._id, categoryName: "கோவை" }, admin, { aiAllowed: false, consecutiveAiFailures: 0 });
  await createPublicSubmission({ headline: "சாலையில் பெரிய பள்ளம்: விபத்து அபாயம்", description: "காந்திபுரம் பேருந்து நிலையம் அருகே சாலையில் பெரிய பள்ளம் உள்ளது. இரவில் வாகன ஓட்டிகள் சிரமப்படுகின்றனர்.", category: String(cat._id), location: "காந்திபுரம்", anonymous: "true", declaration: "true" }, [], "1.1.1.1");
  const photo = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#8899bb" } }).png().toBuffer();
  await rep.saveMyApplication(person, { fullName: "காவ்யா ராமன்", phone: "+919876543210", email: "kavya@example.test", district: "கோவை", city: "பொள்ளாச்சி", region: "பொள்ளாச்சி", designation: "மாவட்ட செய்தியாளர்", idDocType: "voter_id", idNumber: "ABC1234567", declaration: true });
  await rep.uploadMyPhoto(person, photo, "me.png");
  await rep.uploadMyDocument(person, photo, "voter.png");
  await rep.submitMyApplication(person);
  const app_ = (await rep.getApplicationDetail(admin, String((await (await import("../../src/models")).ReporterApplication.findOne({ user: person.id }))!._id))).application;
  await rep.applicationAction(admin, app_.id, { action: "start_review" });
  await rep.setVerification(admin, app_.id, { identityVerified: true, duplicatesChecked: true, phoneVerified: true });
  await rep.applicationAction(admin, app_.id, { action: "approve" });
  const card = await (await import("../../src/models")).PressId.findOne({ reporter: person.id }).lean();
  const { createApp } = await import("../../src/app");
  createApp().listen(4300, () => console.log("READY", JSON.stringify({ external: ext.id, application: app_.id, token: card!.token })));

})();
