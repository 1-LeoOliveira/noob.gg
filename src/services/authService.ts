import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../db";

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,30}$/;
const JWT_EXPIRES_IN = "30d";

export class InvalidCredentialsError extends Error {
  constructor() {
    super("Usuario ou senha invalidos.");
    this.name = "InvalidCredentialsError";
  }
}

export class UsernameTakenError extends Error {
  constructor() {
    super("Esse nome de usuario ja esta em uso.");
    this.name = "UsernameTakenError";
  }
}

export class WeakCredentialsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WeakCredentialsError";
  }
}

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET nao configurado no .env.");
  }
  return secret;
}

export async function registerUser(username: string, password: string) {
  const clean = username.trim();
  if (!USERNAME_PATTERN.test(clean)) {
    throw new WeakCredentialsError(
      "Usuario invalido: use 3 a 30 letras, numeros, pontos, underline ou hifen."
    );
  }
  if (password.length < 6) {
    throw new WeakCredentialsError("A senha precisa ter pelo menos 6 caracteres.");
  }

  const existing = await prisma.user.findUnique({ where: { username: clean } });
  if (existing) {
    throw new UsernameTakenError();
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.create({ data: { username: clean, passwordHash } });
  return { id: user.id, username: user.username };
}

export async function verifyCredentials(username: string, password: string) {
  const user = await prisma.user.findUnique({ where: { username: username.trim() } });
  if (!user) {
    throw new InvalidCredentialsError();
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    throw new InvalidCredentialsError();
  }
  return { id: user.id, username: user.username };
}

export function signToken(userId: string) {
  return jwt.sign({ sub: userId }, getJwtSecret(), { expiresIn: JWT_EXPIRES_IN });
}

export function verifyToken(token: string): { sub: string } | null {
  try {
    return jwt.verify(token, getJwtSecret()) as { sub: string };
  } catch {
    return null;
  }
}
