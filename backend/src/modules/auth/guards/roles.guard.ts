import { Injectable, CanActivate, ExecutionContext, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator';
import { PERMISOS_KEY } from '../../../common/decorators/permisos.decorator';
import { RolesService } from '../../roles/roles.service';

/**
 * Falla cerrado: toda ruta protegida con este guard debe declarar quién entra.
 * - `@Permisos(...)`: pasa si el rol del usuario tiene alguno (admin siempre).
 * - `@Roles(...)`: pasa si el rol del usuario es uno de los nombrados
 *   (se usa para lo exclusivo del admin: usuarios, roles, anulaciones).
 * - Ambos a la vez: se exigen los dos.
 * - Ninguno => 403. Un decorador olvidado bloquea la ruta en vez de abrirla
 *   a cualquier usuario con sesión (incluido el rol `cliente`).
 */
@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly roles: RolesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const destinos = [context.getHandler(), context.getClass()];
    const permisosRequeridos = this.reflector.getAllAndOverride<string[]>(PERMISOS_KEY, destinos);
    const rolesRequeridos = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, destinos);
    const { user } = context.switchToHttp().getRequest();

    const exigePermisos = !!permisosRequeridos?.length;
    const exigeRoles = !!rolesRequeridos?.length;

    if (!exigePermisos && !exigeRoles) {
      this.logger.error(
        `Ruta sin @Permisos ni @Roles (denegada): ${context.getClass()?.name}.${context.getHandler()?.name}`,
      );
      return false;
    }

    if (exigeRoles && !rolesRequeridos!.includes(user?.rol)) return false;

    if (exigePermisos) {
      if (user?.rol === 'admin') return true;
      const propios = await this.roles.permisosDeRol(user?.rol);
      return permisosRequeridos!.some((p) => propios.includes(p));
    }
    return true;
  }
}
