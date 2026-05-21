import mongoose, { Schema, Document } from 'mongoose';

export interface ITextPart {
    text: string;
    href?: string;
}

export interface IBlock {
    type: 'h2' | 'h3' | 'p' | 'ul' | 'cta' | 'links';
    text?: string;
    parts?: ITextPart[];
    items?: string[];
    href?: string;
    label?: string;
    links?: Array<{ text: string; href: string }>;
}

export interface IBlogPost extends Document {
    slug: string;
    title: string;
    description?: string;
    excerpt?: string;
    category: string;
    tags: string[];
    date: string;
    readTime: string;
    coverImage?: string;
    keywords: string[];
    blocks: IBlock[];
    published: boolean;
}

const textPartSchema = new Schema<ITextPart>(
    {
        text: { type: String, required: true },
        href: { type: String },
    },
    { _id: false }
);

const blockSchema = new Schema<IBlock>(
    {
        type:  { type: String, required: true, enum: ['h2', 'h3', 'p', 'ul', 'cta', 'links'] },
        text:  { type: String },
        parts: [textPartSchema],
        items: [{ type: String }],
        href:  { type: String },
        label: { type: String },
        links: [{ type: Schema.Types.Mixed }],
    },
    { _id: false }
);

const blogPostSchema = new Schema<IBlogPost>(
    {
        slug:        { type: String, required: true, unique: true, trim: true, index: true },
        title:       { type: String, required: true, trim: true },
        description: { type: String, trim: true },
        excerpt:     { type: String, trim: true },
        category:    { type: String, default: 'Guide', trim: true },
        tags:        [{ type: String, trim: true }],
        date:        { type: String },
        readTime:    { type: String },
        coverImage:  { type: String },
        keywords:    [{ type: String, trim: true }],
        blocks:      [blockSchema],
        published:   { type: Boolean, default: true },
    },
    { timestamps: true }
);

export const BlogPost = mongoose.model<IBlogPost>('BlogPost', blogPostSchema);
