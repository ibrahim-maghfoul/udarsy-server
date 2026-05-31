import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { User } from '../models/User';
import { News } from '../models/News';
import { Feedback } from '../models/Feedback';
import { RewardRequest } from '../models/RewardRequest';
import { Subject } from '../models/Subject';
import { Lesson } from '../models/Lesson';
import { hashPassword, comparePassword, generateAffiliateCode } from '../utils/auth';
import { deleteFromR2, r2Url } from '../config/r2';
import { cache } from '../utils/cache';

export class UserController {
    // Admin: Get all users (paginated)
    static async getAllUsers(req: AuthRequest, res: Response): Promise<void> {
        try {
            const page = Math.max(1, parseInt(req.query.page as string) || 1);
            const limit = Math.min(200, Math.max(1, parseInt(req.query.limit as string) || 100));
            const skip = (page - 1) * limit;

            const [users, total] = await Promise.all([
                User.find({})
                    .select('-password -refreshToken -calendar')
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limit)
                    .lean(),
                User.countDocuments(),
            ]);

            res.json({ users, total, page, pages: Math.ceil(total / limit) });
        } catch (error) {
            console.error('Get all users error:', error);
            res.status(500).json({ error: 'Failed to get users' });
        }
    }

    // Admin: set user role
    static async setUserRole(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { role } = req.body;
            if (!['user', 'admin', 'instructor', 'teacher'].includes(role)) { res.status(400).json({ error: 'Invalid role' }); return; }
            const user = await User.findByIdAndUpdate(req.params.id, { role }, { new: true }).select('-password -refreshToken');
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }
            res.json(user);
        } catch (error) { res.status(500).json({ error: 'Failed to update role' }); }
    }

    // Admin: set user subscription
    static async setUserSubscription(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { plan, billingCycle, expiresAt } = req.body;
            if (!['free', 'premium', 'pro'].includes(plan)) { res.status(400).json({ error: 'Invalid plan' }); return; }
            const user = await User.findByIdAndUpdate(req.params.id, { subscription: { plan, billingCycle: billingCycle || 'none', expiresAt } }, { new: true }).select('-password -refreshToken');
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }
            res.json(user);
        } catch (error) { res.status(500).json({ error: 'Failed to update subscription' }); }
    }

    // Admin: set a user's email-verification status (unlock gated features
    // without forcing them through the email link — used for legacy/Google
    // accounts and support overrides).
    static async setUserVerified(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { isVerified } = req.body;
            if (typeof isVerified !== 'boolean') { res.status(400).json({ error: 'isVerified must be a boolean' }); return; }
            const update: any = { isVerified };
            // Clearing any pending token keeps state consistent when marking verified.
            if (isVerified) { update.verificationToken = undefined; update.verificationTokenExpiry = undefined; }
            const user = await User.findByIdAndUpdate(req.params.id, update, { new: true }).select('-password -refreshToken');
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }
            res.json(user);
        } catch (error) { res.status(500).json({ error: 'Failed to update verification status' }); }
    }

    // Admin: delete any user
    static async deleteUserAdmin(req: AuthRequest, res: Response): Promise<void> {
        try {
            if (req.params.id === req.userId) { res.status(400).json({ error: 'Cannot delete yourself' }); return; }
            const user = await User.findByIdAndDelete(req.params.id);
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }
            res.json({ message: 'User deleted' });
        } catch (error) { res.status(500).json({ error: 'Failed to delete user' }); }
    }

    // Get user profile
    static async getProfile(req: AuthRequest, res: Response): Promise<void> {
        try {
            const user = await User.findById(req.userId)
                .select('-calendar -refreshToken -sessionId -verificationToken -verificationTokenExpiry -resetPasswordToken -resetPasswordTokenExpiry')
                .lean();

            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            // Guidance resource count is the same for everyone in the same guidance — cache it
            let totalGuidanceResources = 0;
            const guidanceId = (user as any).selectedPath?.guidanceId;
            if (guidanceId) {
                const cacheKey = `guidance:resources:${guidanceId}`;
                const cached = cache.get<number>(cacheKey);
                if (cached !== null) {
                    totalGuidanceResources = cached;
                } else {
                    try {
                        const subjects = await Subject.find({ guidanceId }, '_id').lean();
                        const subjectIds = subjects.map(s => s._id);
                        if (subjectIds.length > 0) {
                            const countResult = await Lesson.aggregate([
                                { $match: { subjectId: { $in: subjectIds } } },
                                { $project: { totalRes: { $add: [
                                    { $size: { $ifNull: ['$coursesPdf', []] } },
                                    { $size: { $ifNull: ['$videos', []] } },
                                    { $size: { $ifNull: ['$exercices', []] } },
                                    { $size: { $ifNull: ['$exams', []] } },
                                    { $size: { $ifNull: ['$resourses', []] } },
                                ]}}},
                                { $group: { _id: null, total: { $sum: '$totalRes' } } },
                            ]);
                            totalGuidanceResources = countResult[0]?.total ?? 0;
                        }
                        cache.set(cacheKey, totalGuidanceResources, 10 * 60_000); // 10 min
                    } catch (err) {
                        console.error('Failed to compute guidance total resources', err);
                    }
                }
            }

            const u = user as any;

            // Self-heal: fix stale lessonId/subjectId values caused by curriculum re-imports
            const progressLessons: any[] = u.progress?.lessons || [];
            if (progressLessons.length > 0) {
                try {
                    const lessonIds = progressLessons.map((l: any) => l.lessonId).filter(Boolean);
                    const lessonDocs = await Lesson.find(
                        { $or: [{ _id: { $in: lessonIds } }, { slug: { $in: lessonIds } }] },
                        'slug subjectId'
                    ).lean();
                    const byId = new Map(lessonDocs.map((l: any) => [String(l._id), { slug: l.slug, subjectId: String((l as any).subjectId || '') }]));
                    const bySlug = new Map(lessonDocs.map((l: any) => [String(l.slug), { slug: l.slug, subjectId: String((l as any).subjectId || '') }]));

                    let repaired = false;
                    const repairs: Promise<any>[] = [];
                    const orphaned: any[] = [];

                    // Phase 1: repair entries found in DB (UUID → slug, fix subjectId)
                    for (const l of u.progress.lessons) {
                        const info = byId.get(l.lessonId) || bySlug.get(l.lessonId);
                        if (!info) { orphaned.push(l); continue; }
                        const oldLessonId = l.lessonId;
                        if (info.slug && l.lessonId !== info.slug) {
                            l.lessonId = info.slug;
                            repairs.push(User.updateOne(
                                { _id: u._id, 'progress.lessons.lessonId': oldLessonId },
                                { $set: { 'progress.lessons.$.lessonId': info.slug, 'progress.lessons.$.subjectId': info.subjectId } }
                            ));
                            repaired = true;
                        } else if (info.subjectId && l.subjectId !== info.subjectId) {
                            l.subjectId = info.subjectId;
                            repairs.push(User.updateOne(
                                { _id: u._id, 'progress.lessons.lessonId': l.lessonId },
                                { $set: { 'progress.lessons.$.subjectId': info.subjectId } }
                            ));
                            repaired = true;
                        }
                    }

                    // Phase 2: recover orphaned entries via resource URL or docId matching
                    console.log(`[repair] orphaned=${orphaned.length} phase1-repairs=${repairs.length}`);
                    let phase2Recovered = 0;
                    for (const l of orphaned) {
                        if (!l.completedResources?.length) continue;
                        const urlsToSearch: string[] = [];
                        const docIdsToSearch: string[] = [];
                        for (const rid of l.completedResources) {
                            try {
                                const decoded = decodeURIComponent(Buffer.from(rid, 'base64').toString('utf8'));
                                if (decoded.startsWith('http')) {
                                    urlsToSearch.push(decoded);
                                } else {
                                    docIdsToSearch.push(rid); // base64 decoded but not a URL — likely a docId
                                }
                            } catch {
                                docIdsToSearch.push(rid); // not valid base64 — treat as raw docId
                            }
                        }
                        console.log(`[repair] entry lessonId=${l.lessonId} urls=${urlsToSearch.length} docIds=${docIdsToSearch.length}`);
                        if (!urlsToSearch.length && !docIdsToSearch.length) continue;
                        const conditions: any[] = [];
                        if (urlsToSearch.length) {
                            conditions.push(
                                { 'coursesPdf.url': { $in: urlsToSearch } },
                                { 'videos.url': { $in: urlsToSearch } },
                                { 'exercices.url': { $in: urlsToSearch } },
                                { 'exams.url': { $in: urlsToSearch } },
                                { 'resourses.url': { $in: urlsToSearch } },
                            );
                        }
                        if (docIdsToSearch.length) {
                            conditions.push(
                                { 'coursesPdf.docId': { $in: docIdsToSearch } },
                                { 'videos.docId': { $in: docIdsToSearch } },
                                { 'exercices.docId': { $in: docIdsToSearch } },
                                { 'exams.docId': { $in: docIdsToSearch } },
                                { 'resourses.docId': { $in: docIdsToSearch } },
                            );
                        }
                        const match = await Lesson.findOne({ $or: conditions }, '_id subjectId').lean();
                        console.log(`[repair]   match=${match ? String((match as any)._id) : 'NOT FOUND'}`);
                        if (!match) continue;
                        const newLessonId = String((match as any)._id);
                        const newSubjectId = String((match as any).subjectId || '');
                        const oldLessonId = l.lessonId;
                        l.lessonId = newLessonId;
                        l.subjectId = newSubjectId;
                        repairs.push(User.updateOne(
                            { _id: u._id, 'progress.lessons.lessonId': oldLessonId },
                            { $set: { 'progress.lessons.$.lessonId': newLessonId, 'progress.lessons.$.subjectId': newSubjectId } }
                        ));
                        repaired = true;
                        phase2Recovered++;
                    }
                    console.log(`[repair] phase2-recovered=${phase2Recovered}`);

                    if (repaired && repairs.length > 0) {
                        Promise.all(repairs).catch(err => console.error('progress repair failed:', err));
                    }
                } catch (err) {
                    console.error('progress self-heal error:', err);
                }
            }

            res.json({
                id: u._id,
                email: u.email,
                displayName: u.displayName,
                photoURL: u.photoURL,
                isPremium: u.subscription?.plan === 'premium' || u.subscription?.plan === 'pro',
                isVerified: u.isVerified ?? false,
                level: u.level,
                subscription: u.subscription,
                progress: u.progress,
                settings: u.settings,
                selectedPath: u.selectedPath,
                phone: u.phone,
                city: u.city,
                age: u.age,
                birthday: u.birthday,
                gender: u.gender,
                schoolName: u.schoolName,
                studyLocation: u.studyLocation,
                role: u.role,
                points: u.points,
                coverPhotoURL: u.coverPhotoURL,
                totalGuidanceResources,
            });
        } catch (error) {
            console.error('Get profile error:', error);
            res.status(500).json({ error: 'Failed to get profile' });
        }
    }

    // Update user profile
    static async updateProfile(req: AuthRequest, res: Response): Promise<void> {
        try {
            const updates = req.body;
            const allowedUpdates = [
                'displayName',
                'phone',
                'city',
                'age',
                'birthday',
                'gender',
                'schoolName',
                'studyLocation',
                'settings',
                'level',
                'selectedPath'
            ];

            const filteredUpdates: any = {};
            Object.keys(updates).forEach(key => {
                if (allowedUpdates.includes(key)) {
                    const value = updates[key];
                    if (value === "" && (key === 'age' || key === 'gender')) return;
                    filteredUpdates[key] = value;
                }
            });

            // Only allow avatar paths for photoURL (not arbitrary URLs)
            if (updates.photoURL) {
                const validAvatars = ['/avatars/male.png', '/avatars/female.png'];
                if (validAvatars.includes(updates.photoURL)) {
                    filteredUpdates.photoURL = updates.photoURL;
                }
            }

            // Convert age to number if present
            if (filteredUpdates.age !== undefined) {
                filteredUpdates.age = parseInt(filteredUpdates.age);
            }
            
            // Parse birthday if present
            if (filteredUpdates.birthday) {
                const bday = new Date(filteredUpdates.birthday);
                filteredUpdates.birthday = bday;
                
                // If age wasn't explicitly provided, calculate it from birthday natively
                if (filteredUpdates.age === undefined) {
                    const monthDiff = new Date().getMonth() - bday.getMonth();
                    let age = new Date().getFullYear() - bday.getFullYear();
                    // subtract 1 if the current month is before the birth month, or if it's the birth month but the day is earlier
                    if (monthDiff < 0 || (monthDiff === 0 && new Date().getDate() < bday.getDate())) {
                        age--;
                    }
                    filteredUpdates.age = age;
                }
            }

            // Phone validation
            if (filteredUpdates.phone) {
                const phoneRegex = /^\+?[0-9]{10,15}$/;
                if (!phoneRegex.test(filteredUpdates.phone)) {
                    res.status(400).json({ error: 'Invalid phone number format' });
                    return;
                }
            }

            // Reset lesson progress when switching guidance (opt-in via resetProgress flag).
            // Progress entries reference subjectIds scoped to the previous guidance; keeping
            // them after a path change makes subject cards show 0% on the new path. Points
            // and activity history are preserved.
            if (req.body.resetProgress === true && filteredUpdates.selectedPath?.guidanceId) {
                filteredUpdates['progress.lessons'] = [];
                filteredUpdates['progress.documentsOpened'] = 0;
                filteredUpdates['progress.videosWatched'] = 0;
                filteredUpdates['progress.learningTime'] = 0;
                filteredUpdates['progress.timeSpentHistory'] = [];
            }

            const user = await User.findByIdAndUpdate(
                req.userId,
                { $set: filteredUpdates },
                { new: true, runValidators: true }
            );

            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            res.json({
                id: user._id,
                email: user.email,
                displayName: user.displayName,
                photoURL: user.photoURL,
                isPremium: user.isPremium,
                level: user.level,
                subscription: user.subscription,
                progress: user.progress,
                settings: user.settings,
                selectedPath: user.selectedPath,
                phone: user.phone,
                city: user.city,
                age: user.age,
                birthday: user.birthday,
                gender: user.gender,
                schoolName: user.schoolName,
                studyLocation: user.studyLocation,
                role: user.role,
                points: user.points,
            });
        } catch (error: any) {
            console.error('Update profile error:', error);
            if (error.name === 'ValidationError') {
                res.status(400).json({ error: error.message });
                return;
            }
            if (error.code === 11000) {
                res.status(400).json({ error: 'Email already in use' });
                return;
            }
            res.status(500).json({ error: 'Failed to update profile' });
        }
    }

    // Change password
    static async changePassword(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { currentPassword, newPassword } = req.body;

            if (!currentPassword || !newPassword) {
                res.status(400).json({ error: 'Current and new passwords are required' });
                return;
            }

            if (newPassword.length < 8) {
                res.status(400).json({ error: 'New password must be at least 8 characters long' });
                return;
            }

            const user = await User.findById(req.userId).select('+password');
            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            const isMatch = await comparePassword(currentPassword, user.password);
            if (!isMatch) {
                res.status(400).json({ error: 'Incorrect current password' });
                return;
            }

            user.password = await hashPassword(newPassword);
            await user.save();

            res.json({ message: 'Password changed successfully' });
        } catch (error) {
            console.error('Change password error:', error);
            res.status(500).json({ error: 'Failed to change password' });
        }
    }

    // Upload profile picture
    static async uploadProfilePicture(req: AuthRequest, res: Response): Promise<void> {
        try {
            if (!req.file) {
                res.status(400).json({ error: 'No file uploaded' });
                return;
            }

            const photoURL         = r2Url((req.file as any).key);
            const photoURLOriginal = r2Url((req.file as any).originalKey);

            const user = await User.findById(req.userId);
            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            if (user.photoURL && user.photoURL !== photoURL) {
                await deleteFromR2(user.photoURL);
                if (user.photoURLOriginal) await deleteFromR2(user.photoURLOriginal);
            }

            user.photoURL         = photoURL;
            user.photoURLOriginal = photoURLOriginal;
            await user.save();

            res.json({ photoURL, photoURLOriginal });
        } catch (error) {
            console.error('Upload photo error:', error);
            res.status(500).json({ error: 'Failed to upload photo' });
        }
    }

    // Delete account
    static async deleteAccount(req: AuthRequest, res: Response): Promise<void> {
        try {
            const user = await User.findById(req.userId);
            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            if (user.photoURL) {
                await deleteFromR2(user.photoURL);
            }

            await User.findByIdAndDelete(req.userId);
            res.json({ message: 'Account deleted successfully' });
        } catch (error) {
            console.error('Delete account error:', error);
            res.status(500).json({ error: 'Failed to delete account' });
        }
    }

    // Admin: Get all feedback/reports (paginated, O(1) user lookup)
    static async getAllFeedback(req: AuthRequest, res: Response): Promise<void> {
        try {
            const page = Math.max(1, parseInt(req.query.page as string) || 1);
            const limit = Math.min(200, Math.max(1, parseInt(req.query.limit as string) || 50));
            const skip = (page - 1) * limit;

            const [feedbacks, total] = await Promise.all([
                Feedback.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
                Feedback.countDocuments(),
            ]);

            const userIds = [...new Set(feedbacks.map(f => f.userId))];
            const users = await User.find({ _id: { $in: userIds } }, 'displayName email photoURL').lean();
            const userMap = new Map(users.map(u => [u._id.toString(), u]));

            const result = feedbacks.map(f => ({
                ...f,
                user: userMap.get(f.userId.toString()) || null,
            }));
            res.json({ data: result, total, page, pages: Math.ceil(total / limit) });
        } catch (error) {
            res.status(500).json({ error: 'Failed to get feedback' });
        }
    }

    // Admin: Update feedback status
    static async updateFeedbackStatus(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { status } = req.body;
            if (!['pending', 'reviewed', 'resolved'].includes(status)) { res.status(400).json({ error: 'Invalid status' }); return; }
            const fb = await Feedback.findByIdAndUpdate(req.params.id, { status }, { new: true });
            if (!fb) { res.status(404).json({ error: 'Not found' }); return; }
            res.json(fb);
        } catch (error) {
            res.status(500).json({ error: 'Failed to update status' });
        }
    }

    // Admin: Delete feedback
    static async deleteFeedback(req: AuthRequest, res: Response): Promise<void> {
        try {
            await Feedback.findByIdAndDelete(req.params.id);
            res.json({ message: 'Deleted' });
        } catch (error) {
            res.status(500).json({ error: 'Failed to delete' });
        }
    }

    // Create report
    static async createReport(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { type, title, description } = req.body;
            const feedback = new Feedback({
                userId: req.userId,
                type,
                title,
                description
            });
            await feedback.save();
            res.status(201).json(feedback);
        } catch (error) {
            console.error('Create report error:', error);
            res.status(500).json({ error: 'Failed to create report' });
        }
    }

    // Get hydrated saved news items
    static async getSavedNews(req: AuthRequest, res: Response): Promise<void> {
        try {
            // Fetch only the savedNews field — avoids loading the full User document
            const user = await User.findById(req.userId, 'progress.savedNews').lean();
            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            const savedIds = (user as any).progress?.savedNews || [];
            if (savedIds.length === 0) {
                res.json([]);
                return;
            }

            const activeNews = await News.find({ _id: { $in: savedIds } }, {
                title: 1, category: 1, type: 1, imageUrl: 1, images: 1, date: 1, card_date: 1, readTime: 1,
            }).lean();

            // Sort by original save order (newest first)
            activeNews.sort((a: any, b: any) =>
                savedIds.indexOf(b._id.toString()) - savedIds.indexOf(a._id.toString())
            );

            res.json(activeNews);
        } catch (error) {
            console.error('Get saved news error:', error);
            res.status(500).json({ error: 'Failed to get saved news' });
        }
    }

    // Toggle saved news (atomic — avoids loading + saving the full User document)
    static async toggleSavedNews(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { newsId } = req.body;
            if (!newsId) {
                res.status(400).json({ error: 'newsId is required' });
                return;
            }

            // Read only the savedNews array — much cheaper than a full user fetch
            const snap = await User.findById(req.userId, 'progress.savedNews').lean();
            if (!snap) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            const savedNews: string[] = (snap as any).progress?.savedNews ?? [];
            const isSaved = savedNews.includes(newsId);

            // Use atomic MongoDB operators — no full document load or save required
            if (isSaved) {
                await User.updateOne({ _id: req.userId }, { $pull: { 'progress.savedNews': newsId } });
            } else {
                await User.updateOne({ _id: req.userId }, { $addToSet: { 'progress.savedNews': newsId } });
            }

            const updatedSavedNews = isSaved
                ? savedNews.filter(id => id !== newsId)
                : [...savedNews, newsId];

            res.json({
                message: `Article ${isSaved ? 'unsaved' : 'saved'} successfully`,
                savedNews: updatedSavedNews,
            });
        } catch (error) {
            console.error('Toggle saved news error:', error);
            res.status(500).json({ error: 'Failed to toggle saved news' });
        }
    }

    // Create simulation for subscription
    static async subscribe(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { plan, billingCycle } = req.body;
            if (!['free', 'premium', 'pro'].includes(plan)) {
                res.status(400).json({ error: 'Invalid plan' });
                return;
            }

            const expiresAt = billingCycle === 'monthly'
                ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
                : billingCycle === 'yearly'
                    ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
                    : undefined;

            const user = await User.findByIdAndUpdate(
                req.userId,
                {
                    subscription: {
                        plan,
                        billingCycle: plan === 'free' ? 'none' : billingCycle,
                        expiresAt: plan === 'free' ? undefined : expiresAt
                    }
                },
                { new: true }
            );

            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            res.json({
                message: 'Subscribed successfully',
                subscription: user.subscription
            });
        } catch (error) {
            console.error('Subscribe error:', error);
            res.status(500).json({ error: 'Failed to subscribe' });
        }
    }

    // Admin: Random Giveaway — grant 1 month premium to a random free user
    static async runGiveaway(_req: AuthRequest, res: Response): Promise<void> {
        try {
            // Find all free users
            const freeUsers = await User.find({ 'subscription.plan': 'free' }, '_id displayName email').lean();
            if (freeUsers.length === 0) {
                res.status(404).json({ error: 'No free users found' });
                return;
            }

            // Pick random winner
            const winner = freeUsers[Math.floor(Math.random() * freeUsers.length)];
            const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

            await User.findByIdAndUpdate(winner._id, {
                subscription: { plan: 'premium', billingCycle: 'none', expiresAt },
            });

            res.json({ message: 'Giveaway winner selected!', winner: { id: winner._id, displayName: winner.displayName, email: winner.email }, expiresAt });
        } catch (error) {
            console.error('Giveaway error:', error);
            res.status(500).json({ error: 'Failed to run giveaway' });
        }
    }

    // Get affiliate code (for sharing)
    static async getAffiliateCode(req: AuthRequest, res: Response): Promise<void> {
        try {
            const user = await User.findById(req.userId);
            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            // Generate code if missing
            if (!user.affiliateCode) {
                user.affiliateCode = generateAffiliateCode();
                await user.save();
            }

            res.json({ affiliateCode: user.affiliateCode });
        } catch (error) {
            console.error('Get affiliate code error:', error);
            res.status(500).json({ error: 'Failed to get affiliate code' });
        }
    }

    // Get contribution count for the month
    static async getContributionStatus(req: AuthRequest, res: Response): Promise<void> {
        try {
            // Select only the fields we need
            const user = await User.findById(req.userId, 'subscription.plan contributionCount').lean();
            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            const u = user as any;
            const isPremium = u.subscription?.plan === 'premium' || u.subscription?.plan === 'pro';
            const LIMIT = 30;
            const now = new Date();
            const resetAt: Date = u.contributionCount?.resetAt || new Date(0);
            const isNewMonth = resetAt.getFullYear() < now.getFullYear() ||
                (resetAt.getFullYear() === now.getFullYear() && resetAt.getMonth() < now.getMonth());

            let count = u.contributionCount?.count || 0;
            if (isNewMonth) {
                count = 0;
                await User.updateOne({ _id: req.userId }, {
                    'contributionCount.count': 0,
                    'contributionCount.resetAt': now,
                });
            }

            res.json({
                count,
                limit: isPremium ? null : LIMIT,
                remaining: isPremium ? null : Math.max(0, LIMIT - count),
                isPremium,
                canContribute: isPremium || count < LIMIT,
            });
        } catch (error) {
            console.error('Get contribution status error:', error);
            res.status(500).json({ error: 'Failed to get contribution status' });
        }
    }

    // Increment contribution count (called after successful upload)
    static async incrementContributionCount(req: AuthRequest, res: Response): Promise<void> {
        try {
            // Select only the fields we need — avoids loading the full User document
            const user = await User.findById(req.userId, 'subscription.plan contributionCount').lean();
            if (!user) {
                res.status(404).json({ error: 'User not found' });
                return;
            }

            const u = user as any;
            const LIMIT = 30;
            const now = new Date();
            const isPremium = u.subscription?.plan === 'premium' || u.subscription?.plan === 'pro';

            if (isPremium) {
                await User.updateOne({ _id: req.userId }, { $inc: { 'contributionCount.count': 1 } });
                res.json({ success: true, unlimited: true });
                return;
            }

            const resetAt: Date = u.contributionCount?.resetAt || new Date(0);
            const isNewMonth = resetAt.getFullYear() < now.getFullYear() ||
                (resetAt.getFullYear() === now.getFullYear() && resetAt.getMonth() < now.getMonth());

            const currentCount = isNewMonth ? 0 : (u.contributionCount?.count || 0);

            if (currentCount >= LIMIT) {
                res.status(429).json({ error: 'Monthly contribution limit reached', limit: LIMIT });
                return;
            }

            await User.updateOne({ _id: req.userId }, {
                'contributionCount.count': currentCount + 1,
                'contributionCount.resetAt': isNewMonth ? now : resetAt,
            });

            res.json({ success: true, count: currentCount + 1, remaining: LIMIT - (currentCount + 1) });
        } catch (error) {
            console.error('Increment contribution count error:', error);
            res.status(500).json({ error: 'Failed to increment contribution count' });
        }
    }

    // Public leaderboard — top 50 users by points
    static async getRankings(_req: AuthRequest, res: Response): Promise<void> {
        try {
            const users = await User.find({ points: { $gt: 0 } })
                .select('displayName photoURL points subscription.plan level.guidance level.level createdAt')
                .sort({ points: -1 })
                .limit(50)
                .lean();

            const ranked = users.map((u, i) => ({
                rank: i + 1,
                displayName: u.displayName,
                photoURL: u.photoURL || null,
                points: u.points || 0,
                plan: (u.subscription as any)?.plan || 'free',
                guidance: (u.level as any)?.guidance || null,
                level: (u.level as any)?.level || null,
            }));

            res.json(ranked);
        } catch (error) {
            console.error('Get rankings error:', error);
            res.status(500).json({ error: 'Failed to get rankings' });
        }
    }

    static async createRewardRequest(req: AuthRequest, res: Response): Promise<void> {
        try {
            const user = await User.findById(req.userId).select('points displayName email subscription').lean();
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }

            const POINTS_THRESHOLD = 10000;
            if ((user.points || 0) < POINTS_THRESHOLD) {
                res.status(400).json({ error: `You need at least ${POINTS_THRESHOLD} points to request a reward.` });
                return;
            }

            const existing = await RewardRequest.findOne({ userId: req.userId, status: 'pending' });
            if (existing) {
                res.status(400).json({ error: 'You already have a pending reward request.' });
                return;
            }

            const request = await RewardRequest.create({
                userId: req.userId,
                userDisplayName: user.displayName,
                userEmail: user.email,
                userPoints: user.points,
            });

            res.status(201).json(request);
        } catch (error) {
            console.error('Create reward request error:', error);
            res.status(500).json({ error: 'Failed to submit reward request' });
        }
    }

    static async getRewardRequests(_req: AuthRequest, res: Response): Promise<void> {
        try {
            const requests = await RewardRequest.find({}).sort({ createdAt: -1 }).lean();
            res.json(requests);
        } catch (error) {
            console.error('Get reward requests error:', error);
            res.status(500).json({ error: 'Failed to get reward requests' });
        }
    }

    static async reviewRewardRequest(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const { status, reviewNotes } = req.body;

            if (!['approved', 'rejected'].includes(status)) {
                res.status(400).json({ error: 'Invalid status' });
                return;
            }

            const request = await RewardRequest.findById(id);
            if (!request) { res.status(404).json({ error: 'Request not found' }); return; }

            request.status = status;
            request.reviewNotes = reviewNotes || '';
            request.reviewedAt = new Date();
            await request.save();

            if (status === 'approved') {
                const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
                await User.findByIdAndUpdate(request.userId, {
                    'subscription.plan': 'pro',
                    'subscription.billingCycle': 'none',
                    'subscription.expiresAt': expiresAt,
                });
            }

            res.json(request);
        } catch (error) {
            console.error('Review reward request error:', error);
            res.status(500).json({ error: 'Failed to review reward request' });
        }
    }

    static async getUserRewardRequests(req: AuthRequest, res: Response): Promise<void> {
        try {
            const requests = await RewardRequest.find({ userId: req.userId }).sort({ createdAt: -1 }).lean();
            res.json(requests);
        } catch (error) {
            console.error('Get user reward requests error:', error);
            res.status(500).json({ error: 'Failed to get reward requests' });
        }
    }
}
