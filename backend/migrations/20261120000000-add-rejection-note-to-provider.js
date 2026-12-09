module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('perfiles_prestador', 'rechazo_verificacion_nota', {
      type: Sequelize.TEXT,
      allowNull: true,
    });
  },
  down: async (queryInterface, Sequelize) => {
    await queryInterface.removeColumn('perfiles_prestador', 'rechazo_verificacion_nota');
  }
};